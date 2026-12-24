// Web pieces an artifact names (design/artifacts.md): a library from a CDN, a stylesheet, a font, a picture. Its frame
// has no network, so each is taken in when the artifact is written, not when it's opened: fetched once, from the
// public internet only (server/integrations/web-pictures.ts), kept as one of its files under _web/<host>/, and the
// document pointed at that copy. So a viewer's address never reaches the CDN, the artifact works in the frame as it
// is, and it keeps working when the CDN changes.
//
// What's taken in: in an HTML file, <script src>, <link href> (a stylesheet, an icon, a preload), <img src>, and the
// url()s of its <style>s; in a CSS file (its own or one taken in), its url()s and @imports, a relative one against
// where that CSS came from. A piece whose tag has `integrity` is taken only if its bytes match it. What it couldn't
// take in (the site didn't answer, it was a web page, there was no room left) is named in the write's answer, and
// the document keeps pointing at the web there, which the frame doesn't load. A module's `import` from a URL isn't
// taken in: the brief says to put libraries in its files.

import crypto from "node:crypto";
import { ARTIFACT_BYTES, ARTIFACT_FILES, artifactBytes, artifactPath, fileType } from "../plugin/shared/artifacts.ts";
import type { ArtifactFiles } from "../plugin/shared/types.ts";
import { fetchWebFile } from "./integrations/web-pictures.ts";

const PIECES_MAX = 32; // pieces fetched for one write
const PIECE_MAX = 5 * 1048576; // the biggest one
const KEEP_MS = 10 * 60e3; // a piece fetched is used again for this long, without fetching it again
export const WEB_DIR = "_web";

export interface WebPieces {
  files: ArtifactFiles;
  taken: { url: string; path: string }[];
  missed: { url: string; why: string }[];
}
interface Got {
  type: string;
  buf: Buffer;
  url: string;
}
// What the server keeps for the write: its bytes (blobs.put), and a file's bytes by its sha (blobs.read).
interface Store {
  put: (buf: Buffer) => string;
  read: (sha: string) => Buffer | null;
}

const recent = new Map<string, { at: number; got: Promise<Got> }>();
function fetched(url: string, hosts: Set<string>): Promise<Got> {
  const was = recent.get(url);
  if (was && Date.now() - was.at < KEEP_MS) return was.got;
  const got = fetchWebFile(url, hosts, PIECE_MAX);
  recent.set(url, { at: Date.now(), got });
  got.catch(() => recent.delete(url));
  if (recent.size > 200) recent.delete(recent.keys().next().value);
  return got;
}

// Its extension, by what the site said it is when its address doesn't say.
const EXT: Record<string, string> = { "text/css": "css", "text/javascript": "js", "application/javascript": "js", "application/x-javascript": "js", "application/json": "json", "font/woff2": "woff2", "font/woff": "woff", "application/font-woff2": "woff2", "application/font-woff": "woff", "font/ttf": "ttf", "font/otf": "otf", "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif", "image/svg+xml": "svg", "image/x-icon": "ico", "image/vnd.microsoft.icon": "ico", "application/wasm": "wasm" };
// Where a piece goes among its files: _web/<host>/<a hash of its address>-<its name>, with an extension that says
// what it is, since that's what it's served as.
function placeOf(url: string, type: string): string {
  const u = new URL(url);
  const host = u.host.replace(/[^\w\-.~@+]/g, "_").slice(0, 60) || "web";
  const ext = EXT[type] || "";
  let name = (u.pathname.split("/").pop() || "").replace(/[^\w\-.~@+]/g, "_").replace(/^\.+/, "").slice(-60) || "file";
  const own = (name.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  if (ext && fileType(`x.${own}`) !== fileType(`x.${ext}`)) name = `${name}.${ext}`;
  const hash = crypto.createHash("sha256").update(url).digest("hex").slice(0, 8);
  return `${WEB_DIR}/${host}/${hash}-${name}`;
}
// The path from the file at `from` to the one at `to`, both paths in the artifact.
function relative(from: string, to: string): string {
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
}
// An address as the web has it: absolute (https://…, or //… as https), or relative to `base` when there is one.
function webUrl(ref: string, base: string | null): string | null {
  const s = ref.trim().replace(/&amp;/g, "&");
  if (!s || /^(data|blob|javascript|mailto|about):/i.test(s) || s.startsWith("#")) return null;
  try {
    const u = /^https?:\/\//i.test(s) ? new URL(s) : s.startsWith("//") ? new URL(`https:${s}`) : base ? new URL(s, base) : null;
    return u && /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}
// Whether these bytes are what `integrity` ("sha384-… sha512-…") says.
function matches(integrity: string, buf: Buffer): boolean {
  const said = integrity.trim().split(/\s+/).map((x) => x.match(/^(sha256|sha384|sha512)-([A-Za-z0-9+/=]+)/)).filter(Boolean);
  return !said.length || said.some((m) => crypto.createHash(m[1]).update(buf).digest("base64") === m[2]);
}

const TAG = /<(script|link|img)\b[^>]*>/gi;
const ATTR = (name: string) => new RegExp(`(\\s${name}\\s*=\\s*)("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
const CSS_URL = /(url\(\s*)("([^"]*)"|'([^']*)'|([^)"'\s]+))(\s*\))|(@import\s+)("([^"]*)"|'([^']*)')/gi;
const STYLE = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;

// The web addresses a CSS names (its url()s and @imports), resolved against `base` (where it came from on the web,
// or null for one of its own files, whose relative ones are its own files).
const cssRefs = (css: string, base: string | null): string[] => [...new Set([...css.matchAll(CSS_URL)].map((m) => webUrl(m[3] ?? m[4] ?? m[5] ?? m[9] ?? m[10] ?? "", base)).filter(Boolean))];
// CSS at `at` (a path in the artifact), with each url() and @import of the web that has a copy (`to`) pointed at it.
function cssPointed(css: string, at: string, base: string | null, to: Map<string, string>): string {
  return css.replace(CSS_URL, (all, open, _q, d, s, bare, close, imp, _q2, d2, s2) => {
    const url = webUrl(d ?? s ?? bare ?? d2 ?? s2 ?? "", base);
    const path = url && to.get(url);
    if (!path) return all;
    return imp ? `${imp}"${relative(at, path)}"` : `${open}"${relative(at, path)}"${close}`;
  });
}
// The pieces an HTML file's tags name: { url: its tag's integrity, or "" }.
function htmlRefs(html: string): Map<string, string> {
  const asked = new Map<string, string>();
  for (const m of html.matchAll(TAG)) {
    const tag = m[0];
    const link = m[1].toLowerCase() === "link";
    if (link && !/\srel\s*=\s*["']?[^"'>]*\b(stylesheet|icon|preload|modulepreload|apple-touch-icon)\b/i.test(tag)) continue;
    const a = tag.match(ATTR(link ? "href" : "src"));
    const url = a && webUrl(a[3] ?? a[4] ?? a[5] ?? "", null);
    if (!url || asked.has(url)) continue;
    const integrity = tag.match(ATTR("integrity"));
    asked.set(url, integrity ? (integrity[3] ?? integrity[4] ?? integrity[5] ?? "") : "");
  }
  for (const m of html.matchAll(STYLE)) for (const url of cssRefs(m[2], null)) if (!asked.has(url)) asked.set(url, "");
  return asked;
}
// An HTML file at `at`, with each tag and <style> that names a piece that has a copy (`to`) pointed at it.
function htmlPointed(html: string, at: string, to: Map<string, string>): string {
  const doc = html.replace(TAG, (tag, name) => {
    const attr = String(name).toLowerCase() === "link" ? "href" : "src";
    const a = tag.match(ATTR(attr));
    const url = a && webUrl(a[3] ?? a[4] ?? a[5] ?? "", null);
    const path = url && to.get(url);
    if (!path) return tag;
    // Its copy is these very bytes (checked against integrity when it had one), and the frame loads it without CORS.
    return tag.replace(ATTR(attr), `$1"${relative(at, path)}"`).replace(ATTR("integrity"), "").replace(ATTR("crossorigin"), "");
  });
  return doc.replace(STYLE, (all, open, css, close) => `${open}${cssPointed(css, at, null, to)}${close}`);
}

// Take in the web pieces of the files that changed (all of them, if `before` is null). -> its files, with what was
// taken in and what wasn't. First every piece is fetched (a stylesheet's own pieces too, two deep), all at once;
// then the ones there's room for are kept, and the files pointed at them.
export async function takeInWeb(files: ArtifactFiles, before: ArtifactFiles | null, store: Store, hosts: Set<string> = new Set(), allowed?: (url: URL) => boolean): Promise<WebPieces> {
  const missed: WebPieces["missed"] = [];
  const got = new Map<string, { path: string; buf: Buffer; at: string } | null>(); // url -> what came, or null
  let tries = 0;

  async function fetchAll(asked: Map<string, string>, depth: number): Promise<void> {
    await Promise.all(
      [...asked].map(async ([url, integrity]) => {
        if (got.has(url)) return;
        got.set(url, null);
        if (++tries > PIECES_MAX) return void missed.push({ url, why: `It takes in up to ${PIECES_MAX} pieces from the web at a time.` });
        let g: Got;
        try {
          // Saved MCP Apps allow only approved asset sites, including redirects and CSS imports.
          g = allowed ? await fetchWebFile(url, new Set(), PIECE_MAX, allowed) : await fetched(url, hosts);
        } catch (e) {
          return void missed.push({ url, why: String(e.message || e).split("\n")[0].slice(0, 200) });
        }
        if (integrity && !matches(integrity, g.buf)) return void missed.push({ url, why: "Its bytes don't match the integrity its tag gives." });
        const path = artifactPath(placeOf(url, g.type));
        if (!path) return void missed.push({ url, why: "It has no name a file can have." });
        got.set(url, { path, buf: g.buf, at: g.url });
        if (fileType(path).startsWith("text/css") && depth < 2) await fetchAll(new Map(cssRefs(g.buf.toString("utf8"), g.url).map((u) => [u, ""])), depth + 1);
      }),
    );
  }

  // The files whose pieces it takes in, and what each names.
  const changed = Object.entries(files)
    .filter(([path, f]) => before?.[path]?.sha !== f.sha && !path.startsWith(`${WEB_DIR}/`) && /^text\/(html|css)/.test(f.type))
    .map(([path, f]) => ({ path, f, text: store.read(f.sha)?.toString("utf8") }))
    .filter((x) => x.text != null && /https?:\/\/|["'(]\/\//i.test(x.text));
  if (!changed.length) return { files, taken: [], missed: [] };
  const asked = new Map<string, string>();
  for (const x of changed) for (const [url, integrity] of x.f.type.startsWith("text/html") ? htmlRefs(x.text) : new Map(cssRefs(x.text, null).map((u) => [u, ""]))) if (!asked.has(url)) asked.set(url, integrity);
  await fetchAll(asked, 0);

  // Kept while there's room, in the order they were named.
  const out: ArtifactFiles = { ...files };
  const to = new Map<string, string>();
  let bytes = artifactBytes(out);
  for (const [url, g] of got) {
    if (!g) continue;
    if (!out[g.path] && Object.keys(out).length + to.size >= ARTIFACT_FILES) missed.push({ url, why: `There's no room: an artifact holds up to ${ARTIFACT_FILES} files.` });
    else if (bytes + g.buf.length > ARTIFACT_BYTES) missed.push({ url, why: `There's no room: that would make it over the ${Math.round(ARTIFACT_BYTES / 1048576)} MB an artifact holds.` });
    else {
      to.set(url, g.path);
      bytes += g.buf.length;
    }
  }
  const taken: WebPieces["taken"] = [];
  for (const [url, path] of to) {
    const g = got.get(url);
    const buf = fileType(path).startsWith("text/css") ? Buffer.from(cssPointed(g.buf.toString("utf8"), path, g.at, to), "utf8") : g.buf;
    out[path] = { sha: store.put(buf), size: buf.length, type: fileType(path) };
    taken.push({ url, path });
  }
  for (const x of changed) {
    const next = x.f.type.startsWith("text/html") ? htmlPointed(x.text, x.path, to) : cssPointed(x.text, x.path, null, to);
    if (next === x.text) continue;
    const buf = Buffer.from(next, "utf8");
    out[x.path] = { sha: store.put(buf), size: buf.length, type: x.f.type };
  }
  return { files: out, taken, missed };
}

// One HTML file on its own (a figure in a doc, whose frame loads nothing at all): its web pieces taken in the same way,
// and put in the file itself. -> the file, and what it still can't have, with why.
export async function inlineWeb(html: string, hosts: Set<string> = new Set()): Promise<{ html: string; missed: WebPieces["missed"] }> {
  const kept = new Map<string, Buffer>();
  const put = (buf: Buffer) => {
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    kept.set(sha, buf);
    return sha;
  };
  const buf = Buffer.from(html, "utf8");
  const r = await takeInWeb({ "index.html": { sha: put(buf), size: buf.length, type: fileType("index.html") } }, null, { put, read: (sha) => kept.get(sha) || null }, hosts);
  const bytes = (p: string) => (r.files[p] ? kept.get(r.files[p].sha) || null : null);
  const data = (p: string) => `data:${r.files[p].type.split(";")[0]};base64,${bytes(p)!.toString("base64")}`;
  const beside = (from: string, ref: string) => new URL(ref, `file:///${from}`).pathname.slice(1);
  const here = (from: string, ref: string) => ((p) => (/^[a-z]+:/i.test(ref) || !bytes(p) ? null : p))(beside(from, ref));
  const css = (text: string, from: string, deep = 0): string =>
    text
      // An @import whole, with its ; and what it's for (a width, print): what's in it, in its place.
      .replace(/@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;{}]*);?/gi, (all, _q, ref, media) => {
        const p = here(from, ref);
        if (!p) return all;
        const inner = deep < 3 ? css(bytes(p)!.toString("utf8"), p, deep + 1) : "";
        return media.trim() ? `@media ${media.trim()}{${inner}}` : inner;
      })
      .replace(CSS_URL, (all, open, _q, d, s, bare, close) => {
        const p = open && here(from, d ?? s ?? bare ?? "");
        return p ? `${open}"${data(p)}"${close}` : all;
      });
  const out = bytes("index.html")!.toString("utf8")
    .replace(/<script\b([^>]*?)\ssrc\s*=\s*"(_web\/[^"]+)"([^>]*)>\s*<\/script>/gi, (all, a, p, b) => (bytes(p) ? `<script${a}${b}>${bytes(p)!.toString("utf8").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}</script>` : all))
    .replace(/<link\b[^>]*\shref\s*=\s*"(_web\/[^"]+)"[^>]*>/gi, (all, p) => (!bytes(p) ? all : /^text\/css/.test(r.files[p].type) ? `<style>${css(bytes(p)!.toString("utf8"), p).replace(/<\/style/gi, "<\\/style")}</style>` : ""))
    .replace(/(<img\b[^>]*\ssrc\s*=\s*)"(_web\/[^"]+)"/gi, (all, a, p) => (bytes(p) ? `${a}"${data(p)}"` : all))
    .replace(STYLE, (_, open, text, close) => `${open}${css(text, "index.html")}${close}`);
  const missed = [...r.missed];
  // Code a module asks the web for as it runs.
  for (const m of out.matchAll(/\b(?:import\s*\(?|from)\s*["'](https?:\/\/[^"'\s]+)["']/g)) if (!missed.some((x) => x.url === m[1])) missed.push({ url: m[1], why: "loaded by code as the figure runs, and a figure has no network" });
  return { html: out, missed };
}
