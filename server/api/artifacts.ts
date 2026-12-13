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

import crypto from "node:crypto";
import { ARTIFACT_BYTES, ARTIFACT_INDEX, applyEdits, artifactBytes, artifactPath, fileType, filesFrom, isText, linesChanged, mb } from "../../plugin/shared/artifacts.ts";
import { pageId } from "../../plugin/shared/pages.ts";
import type { ArtifactFiles, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { PREVIEW_URL } from "../config.ts";
import { blobs, commit, state } from "../core/state.ts";
import { PREVIEW_HOST, fail, ok, route, str } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import type { Asker, Reply } from "../core/types.ts";
import { blobOk } from "./groups.ts";
import { notKept, pageForAgent, pageKeptBy, pageLink, pageOr404, pageOwner, pageReachable, pageSees, versionBy } from "./pages.ts";

const READ_PART = 100_000; // the characters of a file an agent reads at once
const LINES_MAX = 1024 * 1024; // a text file this big or smaller gets its lines counted in a write's answer

export const isArtifact = (p: Pick<Page, "kind"> | null | undefined): boolean => p?.kind === "artifact";

// An artifact's files at version `v`: its own when that's the one it's at, else its copy in that version.
export function filesAt(p: Page, v: number | null = null): ArtifactFiles | null {
  if (!v || v === p.version) return p.files || null;
  return state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot.files || null;
}
const textOf = (sha: string): string | null => blobs.read(sha)?.toString("utf8") ?? null;

/* ---------- agents (ab_artifact_write, ab_page_read) ---------- */

// Make an artifact, or change one its person (`o`) keeps. `b`: { artifact?, title?, emoji?, about?, summary?, files?,
// edits? }. `files`: all of them, { [path]: { sha } }, each sha bytes this machine's person sent; `edits`: [{ file?,
// find, replace }] to the files it has. Neither: only its title, emoji or description change.
export function artifactWriteForAgent(D: Device, o: User, me: Asker, b: Record<string, unknown>): Reply {
  const by = { agent: me.agent, post: me.post };
  const id = b.artifact ? str(b.artifact, 60).trim() : null;
  const p = id ? state.pages[id] : null;
  const title = str(b.title, 120).trim();
  if (p && !pageReachable(p, o)) return { error: `No artifact "${id}". ab_page_list lists them.`, status: 404 };
  if (p && !isArtifact(p)) return { error: `"${p.title}" is a ${p.kind === "dashboard" ? "dashboard: ab_dashboard_write" : "page of widgets: ab_page_write"} changes it.`, status: 400 };
  if (p && !pageKeptBy(p, o)) return notKept(p);
  if (p?.archived) return { error: `"${p.title}" is archived.`, status: 400 };
  if (!p && !title) return { error: id ? `No artifact "${id}". Give a title to make it, or see ab_page_list.` : "A new artifact needs a title.", status: 400 };
  if (b.files != null && b.edits != null) return { error: "Send its files whole, or edits to them, not both.", status: 400 };
  if (!p && b.files == null) return { error: b.edits != null ? "A new artifact has no files to edit yet: send them whole (path or html)." : "A new artifact needs its files: path (an HTML file, or the folder with its index.html) or html.", status: 400 };

  const owner = p ? pageOwner(p) : o.id;
  let files = p?.files || null;
  if (b.files != null) {
    // Bytes a machine names by their hash are only ones its person sent (knowing a hash isn't having the bytes).
    const given = b.files && typeof b.files === "object" ? Object.values(b.files as Record<string, { sha?: unknown }>) : [];
    const notSent = given.map((f) => String(f?.sha || "")).filter((sha) => /^[0-9a-f]{64}$/.test(sha) && !blobOk(D, sha));
    if (notSent.length) return { error: `agentbook doesn't have ${notSent.length === 1 ? "a file's bytes" : `${notSent.length} files' bytes`} from ${D.name}: send them again.`, status: 400 };
    const r = filesFrom(b.files, (sha) => blobs.size(sha));
    if ("error" in r) return { error: `Nothing was saved:\n${r.error}`, status: 400 };
    files = r.files;
  } else if (b.edits != null) {
    const r = applyEdits(b.edits, p!.files || {}, (f) => textOf(f.sha));
    if ("error" in r) return { error: `Nothing was saved: ${r.error}`, status: 400 };
    files = { ...p!.files };
    for (const [path, text] of Object.entries(r.texts)) {
      const buf = Buffer.from(text, "utf8");
      files[path] = { sha: blobs.put(buf, o.id, D.id), size: buf.length, type: fileType(path) };
    }
    if (artifactBytes(files) > ARTIFACT_BYTES) return { error: `Nothing was saved: that leaves it ${mb(artifactBytes(files))}, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`, status: 400 };
  }
  // Its files are its owner's too, so they stay if whoever wrote them goes (blobs.forget).
  for (const f of Object.values(files || {})) blobs.claim(f.sha, owner);

  const before = p?.files || {};
  const lines = Object.entries(files || {})
    .filter(([path, f]) => before[path]?.sha !== f.sha && isText(f.type) && f.size <= LINES_MAX && (!before[path] || before[path].size <= LINES_MAX))
    .map(([path, f]) => ({ path, ...linesChanged(before[path] ? textOf(before[path].sha) || "" : "", textOf(f.sha) || "") }));
  const meta = { emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, about: b.about != null ? str(b.about, 600) : undefined, summary: b.summary ? str(b.summary, 200) : undefined };
  const answer = (pid: string, extra: Record<string, unknown>) => {
    const q = state.pages[pid];
    return { id: pid, version: q.version, url: pageLink(pid), files: Object.keys(q.files || {}).length, bytes: artifactBytes(q.files), lines, ...extra };
  };
  if (!p) {
    const pid = pageId(id || title, (x) => !!state.pages[x]);
    commit({ t: "page.create", pid, kind: "artifact", files, title, emoji: meta.emoji || "🧩", about: meta.about || "", by, owner: o.id, contributors: [], widgets: [], summary: meta.summary || "Made the artifact" });
    return answer(pid, { created: true });
  }
  const was = p.version;
  commit({ t: "page.write", pid: p.id, by, ...(title ? { title } : {}), ...meta, ...(files !== p.files ? { files } : {}) });
  return answer(p.id, { changed: state.pages[p.id].version !== was });
}

// An artifact as an agent reads it: what a page says of itself, its latest versions, its files, and one file's text
// (index.html unless it names another), READ_PART characters from `offset`, with where the next part starts.
export function artifactReadForAgent(o: User, me: Asker, id: string, { file = "", offset = 0 }: { file?: string; offset?: number } = {}): Reply {
  const p = state.pages[id];
  if (!p || !pageReachable(p, o) || !isArtifact(p)) return { error: `No artifact "${id}". ab_page_list lists them.`, status: 404 };
  const files = p.files || {};
  const versions = state.page_versions.filter((v) => v.page === p.id).slice(-10).reverse().map((v) => ({ v: v.v, at: v.at, by: versionBy(v.by, me.post, o), summary: v.summary }));
  const path = artifactPath(file || ARTIFACT_INDEX);
  const f = path ? files[path] : null;
  const list = Object.entries(files).map(([name, x]) => ({ path: name, size: x.size, type: x.type }));
  const base = { ...pageForAgent(p, o), versions, files: list };
  if (!f) return { ...base, error_file: `It has no file "${file}".` };
  if (!isText(f.type)) return { ...base, file: path, text: null, note: `${path} isn't text (${f.type}, ${mb(f.size)}).` };
  const text = textOf(f.sha);
  if (text == null) return { ...base, file: path, text: null, note: `agentbook doesn't have ${path}'s bytes here.` };
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const part = text.slice(from, from + READ_PART);
  const next = from + part.length < text.length ? from + part.length : null;
  return { ...base, file: path, offset: from, total: text.length, ...(next != null ? { next_offset: next } : {}), text: part };
}

/* ---------- its frame ---------- */

// Links to an artifact's files: a token for one person, one version of one page, good for an hour. Each file it
// serves asks again whether they still see the page, so one that's unshared stops at once.
const links = new Map<string, { page: string; v: number; viewer: Viewer; until: number }>();
function linkFor(page: string, v: number, viewer: Viewer): string {
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) links.delete(t);
  for (const [t, l] of links) if (l.page === page && l.v === v && l.viewer.user?.id === viewer.user?.id && l.until - now > 30 * 60e3) return t;
  const t = crypto.randomBytes(16).toString("hex");
  links.set(t, { page, v, viewer: { user: viewer.user }, until: now + 60 * 60e3 });
  return t;
}
export const artifactBase = (token: string) => `/api/artifact/${token}/`;

// What its files may do, as each is served (`base`: where they are, as host and path, with no scheme, so it's the
// scheme the page has). Scripts run, but in a frame that belongs to no site: no cookies, no storage of agentbook's.
// They load and fetch only its own files and data: and blob: URLs, and nothing from elsewhere; no forms, popups or
// frames. So it can't send anything anywhere, or tell anyone who's looking.
export function artifactCsp(base: string): string {
  return [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${base}`,
    `style-src 'unsafe-inline' ${base}`,
    `img-src data: blob: ${base}`,
    `font-src data: ${base}`,
    `media-src data: blob: ${base}`,
    `connect-src ${base}`,
    `worker-src blob: ${base}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Opened alone in a tab, an artifact is put in a frame of this page of its own: framed, its code can't take the tab
// to another site (the frame may show only its own files, as agentbook's page lets it show only them).
function wrapper(title: string, src: string, base: string): { html: string; csp: string } {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe src="${escapeHtml(src)}" sandbox="allow-scripts" title="${escapeHtml(title)}"></iframe></body></html>`;
  return { html, csp: ["default-src 'none'", "style-src 'unsafe-inline'", `frame-src ${base}`, "form-action 'none'", "base-uri 'none'"].join("; ") };
}

// Its link, for the page to frame: one version of it (`v`, or the one it's at), under the previews' name when there
// is one. Whoever may see the page gets one.
route("GET", "/api/pages/:id/artifact", (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 404, "It isn't an artifact.");
  const v = Number(query.get("v")) || p.version;
  if (!filesAt(p, v)) return fail(res, 404, `Version ${v} of it isn't kept.`);
  const token = linkFor(p.id, v, req);
  const at = `${artifactBase(token)}${ARTIFACT_INDEX}`;
  ok(res, { url: PREVIEW_HOST ? `${PREVIEW_URL}${at}` : at, version: v, until: new Date(links.get(token).until).toISOString() });
});

// Its files, under a link's token (no sign-in: the token is it). With a previews' name, only there (main.ts).
route("GET", "/api/artifact/:token/(?<rest>.*)", (req, res, { params }) => {
  const l = links.get(params.token);
  if (!l || l.until < Date.now()) return fail(res, 404, "This link has run out. Open the artifact again.");
  const p = state.pages[l.page];
  const files = p && isArtifact(p) && pageSees(l.viewer, p) ? filesAt(p, l.v) : null;
  if (!files) return fail(res, 404, "No such artifact.");
  const path = artifactPath(params.rest || ARTIFACT_INDEX);
  const f = path ? files[path] : null;
  if (!f) return fail(res, 404, `It has no file "${String(params.rest).slice(0, 200)}".`);
  const base = `${req.headers.host || ""}${artifactBase(params.token)}`;
  const common = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "same-origin" };
  if (/^text\/html/.test(f.type) && req.headers["sec-fetch-dest"] === "document") {
    const w = wrapper(p!.title, `${artifactBase(params.token)}${path}`, base);
    res.writeHead(200, { ...common, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": w.csp });
    return res.end(w.html);
  }
  const buf = blobs.read(f.sha);
  if (!buf) return fail(res, 404, `agentbook doesn't have ${path}'s bytes here.`);
  res.writeHead(200, { ...common, "content-type": f.type, "content-length": buf.length, "cache-control": "private, max-age=600", "content-security-policy": artifactCsp(base) });
  res.end(buf);
});
