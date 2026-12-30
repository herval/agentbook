// An artifact in one HTML file, which opens anywhere with nothing beside it and no network: a document with the files it
// loads put in it. What a tag or a stylesheet names goes where it's named (a script, a <style>, a picture as data), and
// what a script asks for as it runs is answered from the document by web/alone/main.ts, which runs first in it.
//
// server/alone.ts makes the file. The same code makes the documents inside it, in the browser, as they're opened: a
// canvas's screens, a design system's components, another page a link goes to. So plain values and text, no Node here.
//
// A file of it is `relic:/<path>` wherever an address is needed: a base for its relative ones, and a module's name.

export interface Kept {
  type: string;
  text?: string;
  b64?: string; // when it isn't text
}
export type Files = Record<string, Kept>;
export const OWN = "relic:/";
// Where what the document needs to run is in it: what it knows, as JSON, and the code that answers from that.
export const ALONE_SAYS = "relic-alone";
export const ALONE_JS = "relic-alone-js";
export const BRIDGE_JS = "relic-alone-bridge";

// What's known in the document. Only the first has the files: one inside it asks for what it needs.
export interface Says {
  at: string; // which of the files it is
  title: string;
  files: Files;
  // In a document inside another: the paths there are, as `files` is empty; and how it opens.
  inside?: { paths: string[]; theme?: string; hash?: string };
  // What it's kept by in the browser it's opened in.
  key?: string;
  rows?: Record<string, Record<string, unknown>>;
  people?: Record<string, unknown>;
  // What each dataset of a dashboard answered, by its id.
  answers?: Record<string, unknown>;
  // What its live routine last returned.
  data?: unknown;
}

// What's known in the one a doc or a grid of widgets is, which web/alone/reader.tsx draws: a package's files, and each html block of it as its
// document.
export interface Reads {
  title: string;
  files: Files;
  live: Record<string, string>;
  // Over a grid: its title, and which numbers its panels have.
  head?: string;
  font: string;
}

/* ---------- a file, by an address in another ---------- */

const address = (path: string) => OWN + path.split("/").map(encodeURIComponent).join("/");
// The path `ref` names, seen from the file at `from`, with its ?query and #name; null when it's somewhere else.
export function pathFrom(from: string, ref: string): { path: string; more: string } | null {
  const s = String(ref ?? "").trim();
  if (!s || s.startsWith("#") || s.startsWith("//")) return null;
  try {
    const u = new URL(s, address(from));
    return u.protocol === "relic:" ? { path: decodeURIComponent(u.pathname).replace(/^\/+/, ""), more: u.search + u.hash } : null;
  } catch {
    return null;
  }
}
// The one of `paths` it is: itself, or an upload, which is named without its extension.
export function known(paths: Iterable<string>, path: string): string | null {
  const upload = /^_blob\/[\w-]{1,64}$/.test(path) ? `${path}.` : "";
  let found: string | null = null;
  for (const p of paths) {
    if (p === path) return p;
    if (upload && p.startsWith(upload)) found = p;
  }
  return found;
}
export const isHtml = (k: Kept | null | undefined): boolean => /^text\/html/.test(k?.type || "");

export function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const urls = new WeakMap<Kept, string>();
export function dataUrl(k: Kept): string {
  let u = urls.get(k);
  if (!u) urls.set(k, (u = `data:${k.type.replace(/\s/g, "")};base64,${k.b64 ?? base64(new TextEncoder().encode(k.text || ""))}`));
  return u;
}

/* ---------- into a document ---------- */

// JSON in a script tag, which nothing in it breaks out of.
export const inScript = (v: unknown): string => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const plain = (s: string) => s.replace(/&(amp|quot|lt|gt|#39);/g, (_, e) => ({ amp: "&", quot: '"', lt: "<", gt: ">", "#39": "'" })[e as "amp"]);

const attrOf = (name: string) => new RegExp(`(\\s${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
function attr(tag: string, name: string): string | null {
  const m = attrOf(name).exec(tag);
  return m ? plain(m[2] ?? m[3] ?? m[4] ?? "") : null;
}
const without = (tag: string, name: string) => tag.replace(attrOf(name), "");
const has = (tag: string, name: string) => new RegExp(`\\s${name}(?=[\\s=/>]|$)`, "i").test(tag);

// Which attributes of a tag name a file it shows.
const NAMES: Record<string, string[]> = { img: ["src"], source: ["src"], video: ["src", "poster"], audio: ["src"], track: ["src"], embed: ["src"], input: ["src"], object: ["data"], image: ["href", "xlink:href"], iframe: ["src"] };
// A comment, a tag with its text inside (a script, a stylesheet), or any other tag.
const PART = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/\1\s*>|<([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const CSS_NAMES = /(@import\s+)(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^\s"');]+))(?:\s*\))?|url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi;
// A module's `import … from "…"`, `import "…"`, `export … from "…"` and `import("…")`.
const IMPORTS = /(\b(?:import|export)\b[\w$\s{},*]*?\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)(["'])([^"'\n]+)\2/g;
const JS = /^(?:|module|(?:text|application)\/(?:javascript|ecmascript|x-javascript))$/i;
const isJs = (k: Kept | null) => /javascript/.test(k?.type || "");

// The files of `files` put in documents, and in one another. `used`: the ones that went in as they're named.
export class Inliner {
  readonly #files: Files;
  readonly used = new Set<string>();
  constructor(files: Files) {
    this.#files = files;
  }
  #at(from: string, ref: string): { path: string; kept: Kept; more: string } | null {
    const to = pathFrom(from, ref);
    const path = to && known(Object.keys(this.#files), to.path);
    return path ? { path, kept: this.#files[path], more: to!.more } : null;
  }
  // A picture, a font, a clip or a stylesheet, as data; null when `ref` isn't one of the files.
  #data(from: string, ref: string, seen: string[] = []): string | null {
    const f = this.#at(from, ref);
    if (!f || isHtml(f.kept)) return null;
    this.used.add(f.path);
    if (!/^text\/css/.test(f.kept.type)) return dataUrl(f.kept) + (/^image\/svg/.test(f.kept.type) ? (/#.*$/.exec(f.more)?.[0] ?? "") : "");
    return seen.includes(f.path) ? "data:text/css," : dataUrl({ type: f.kept.type, text: this.css(f.kept.text || "", f.path, [...seen, f.path]) });
  }
  // A stylesheet's words, with what it names in them.
  css(text: string, at: string, seen: string[] = [at]): string {
    return text.replace(CSS_NAMES, (all, imports, a, b, c, d, e, f) => {
      const data = this.#data(at, a ?? b ?? c ?? d ?? e ?? f ?? "", seen);
      return data ? `${imports || ""}url("${data}")` : all;
    });
  }

  /* ---------- modules ---------- */

  // The modules there are, by the name each is asked for: the document's import map. A module's own imports are of those
  // names, as one that's data has no address for a relative one to start at.
  readonly modules: Record<string, string> = {};
  #module(path: string): string {
    const name = address(path);
    if (!(name in this.modules)) {
      this.used.add(path);
      this.modules[name] = ""; // two that import each other
      this.modules[name] = dataUrl({ type: "text/javascript;charset=utf-8", text: this.js(this.#files[path].text || "", path) });
    }
    return name;
  }
  // A module a script loads by a name of its own (`as`).
  load(path: string, as: string): void {
    if (this.#files[path]) this.modules[as] = this.modules[this.#module(path)];
  }
  js(text: string, at: string): string {
    return text
      .replace(IMPORTS, (all, lead, q, ref) => {
        const f = /^(\.{0,2}\/|relic:)/.test(ref) ? this.#at(at, ref) : this.#named(ref);
        return f && isJs(f.kept) ? `${lead}${q}${this.#module(f.path)}${q}` : all;
      })
      .replace(/\bimport\.meta\.url\b/g, () => JSON.stringify(address(at)));
  }
  // What the document's own import map calls the files: a module that asks by one of those names gets the file's.
  readonly #names: [name: string, to: string][] = [];
  #importMap(text: string, at: string): void {
    let map: { imports?: Record<string, unknown> };
    try {
      map = JSON.parse(text);
    } catch {
      return;
    }
    for (const [name, to] of Object.entries(map?.imports || {})) {
      if (typeof to !== "string") continue;
      const own = pathFrom(at, to);
      if (own) this.#names.push([name, own.path]);
      else this.modules[name] = to;
    }
    this.#names.sort((a, b) => b[0].length - a[0].length);
  }
  #named(ref: string): { path: string; kept: Kept } | null {
    const n = this.#names.find(([name]) => name === ref || (name.endsWith("/") && ref.startsWith(name)));
    return n ? this.#at("", address(n[1]) + ref.slice(n[0].length)) : null;
  }

  /* ---------- a page ---------- */

  html(text: string, at: string): string {
    return text.replace(PART, (all, block, given, inner, tag, attrs) => {
      const name = String(block || tag || "").toLowerCase();
      if (!name || name === "textarea" || name === "title") return all;
      if (name === "script") return this.#script(all, given, inner, at);
      if (name === "style") return `<style${given}>${this.css(inner, at)}</style>`;
      let out = `<${tag}${attrs}>`;
      if (name === "link") return this.#link(out, at);
      for (const n of NAMES[name] || []) {
        const ref = attr(out, n);
        const f = ref ? this.#at(at, ref) : null;
        if (!f) continue;
        // A document inside it is put there as it opens (web/alone/main.ts).
        if (isHtml(f.kept)) out = name === "iframe" ? out.replace(/^<iframe/i, '<iframe srcdoc=""') : out;
        else out = this.#to(out, n, this.#data(at, ref!)!);
      }
      const set = name === "img" || name === "source" ? attr(out, "srcset") : null;
      if (set) out = this.#to(out, "srcset", set.split(/,\s+/).map((x) => x.trim().split(/\s+/)).map(([ref, ...size]) => [this.#data(at, ref) || ref, ...size].join(" ")).join(", "));
      const style = attr(out, "style");
      return style && /url\(/i.test(style) ? this.#to(out, "style", this.css(style, at)) : out;
    });
  }
  #to = (tag: string, name: string, value: string) => tag.replace(attrOf(name), (_, lead) => `${lead}"${escaped(value)}"`);
  #link(tag: string, at: string): string {
    const ref = attr(tag, "href");
    const f = ref ? this.#at(at, ref) : null;
    if (!f) return tag;
    const rel = (attr(tag, "rel") || "").toLowerCase();
    if (/\bstylesheet\b/.test(rel)) {
      this.used.add(f.path);
      const more = ["media", "title", "id"].flatMap((n) => (attr(tag, n) ? [` ${n}="${escaped(attr(tag, n)!)}"`] : []));
      return `<style${more.join("")}>${this.css(f.kept.text || "", f.path).replace(/<\/style/gi, "<\\/style")}</style>`;
    }
    if (/\bicon\b/.test(rel)) return this.#to(tag, "href", this.#data(at, ref!) || ref!);
    return ""; // asked for ahead of time, and here already
  }
  #script(all: string, given: string, inner: string, at: string): string {
    const type = (attr(`<script${given}>`, "type") || "").trim();
    if (/^importmap$/i.test(type)) return this.#importMap(inner, at), "";
    if (!JS.test(type)) return all;
    const module = /^module$/i.test(type);
    const ref = attr(`<script${given}>`, "src");
    if (ref == null) return `<script${given}>${this.js(inner, at)}</script>`;
    const f = this.#at(at, ref);
    if (!f) return all;
    const rest = ["src", "integrity", "crossorigin"].reduce(without, `<script${given}>`);
    if (module) return rest.replace(/>$/, () => ` src="${this.modules[this.#module(f.path)]}">`) + "</script>";
    this.used.add(f.path);
    const text = this.js(f.kept.text || "", f.path);
    // One that waits for the page, or that a tag can't hold as it is, keeps an address.
    if (has(rest, "defer") || has(rest, "async") || /<\/script|<!--/i.test(text)) return rest.replace(/>$/, () => ` src="${dataUrl({ type: "text/javascript;charset=utf-8", text })}">`) + "</script>";
    return `${rest}${text}</script>`;
  }
}

/* ---------- the document ---------- */

// It loads nothing from elsewhere and sends nothing out, as in agentbook, where its frame has no network.
export const ALONE_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data:; media-src data: blob:; connect-src data: blob:; worker-src data: blob:; frame-src data: blob:; object-src data: blob:; form-action 'none'; base-uri 'none'";
export const ALONE_CSP = `<meta http-equiv="Content-Security-Policy" content="${ALONE_POLICY}">`;
// Code in a script tag, which nothing in it breaks out of.
export const codeIn = (js: string): string => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

// What runs first in it: web/alone/main.ts, then agentbook's part (server/page-frame.ts), which asks that.
export interface Runs {
  js: string;
  bridge: string;
}
// The file at `says.at`, of `files`, as a document of its own. What it knows goes in it: the files it may ask for, less the
// ones already where they're named, unless a script or another page names them too.
export function aloneDocument(files: Files, says: Omit<Says, "files">, runs: Runs): string {
  const put = new Inliner(files);
  const html = put.html(files[says.at]?.text || "", says.at);
  const texts = Object.entries(files).filter(([path, k]) => path !== says.at && k.text != null && !/^text\/css|^image\//.test(k.type)).map(([, k]) => k.text!);
  const scripts = [...texts, ...[...(files[says.at]?.text || "").matchAll(/<script\b[^>]*>([\s\S]*?)<\/script/gi)].map((m) => m[1])];
  const others = Object.entries(files).some(([path, k]) => path !== says.at && isHtml(k));
  const asked = (path: string) => others || !put.used.has(path) || scripts.some((s) => s.includes(path.split("/").at(-1)!));
  const kept: Files = says.inside ? {} : Object.fromEntries(Object.entries(files).filter(([path]) => asked(path)));
  const map = Object.keys(put.modules).length ? `<script type="importmap">${inScript({ imports: put.modules })}</script>` : "";
  // The charset first: a browser looks for that in the first kilobyte, and what's put in here is longer.
  const head = `<meta charset="utf-8">${ALONE_CSP}${/<title[\s>]/i.test(html) ? "" : `<title>${escaped(says.title)}</title>`}<script type="application/json" id="${ALONE_SAYS}">${inScript({ ...says, files: kept } satisfies Says)}</script><script id="${ALONE_JS}">${codeIn(runs.js)}</script><script id="${BRIDGE_JS}">${codeIn(runs.bridge)}</script>${map}`;
  const at = /<head(\s[^>]*)?>/i.exec(html) || /<html(\s[^>]*)?>/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
  const end = at ? at.index + at[0].length : 0;
  return `${at ? "" : "<!doctype html>"}${html.slice(0, end)}${head}${html.slice(end)}`;
}
