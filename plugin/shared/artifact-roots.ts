// A site as its build makes it names its files from the root of its address (/assets/index.js), as it's served at one.
// An artifact's files are under a path of their own, so there each such address is made relative, when it names one of
// the files: in HTML (a tag's address), CSS (a url()) and code (a string that's all an address). Anything else that
// starts with a slash (a route, an API's path) stays as written.

import { ARTIFACT_INDEX } from "./artifacts.ts";

export function relativeTo(from: string, to: string): string {
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  const up = a.slice(i).map(() => "..");
  return [...(up.length ? up : ["."]), ...b.slice(i)].join("/");
}
const ATTR = /(\s(?:src|href|poster|data-src)\s*=\s*)(["'])\/(?!\/)([^"']*)\2/gi;
const SRCSET = /(\s(?:srcset|imagesrcset)\s*=\s*)(["'])([^"']*)\2/gi;
const SCRIPT = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;
const STYLE = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
const CSS_URL = /(url\(\s*["']?|@import\s+["'])\/(?!\/)([^"')\s]+)/gi;
// A string that's an address, or one inside a string (\"/assets/x.css\": a page's data, as its server wrote it in).
const STRING = /((?:\bimport\s*\(?|\bfrom)\s*)?(\\?["'`])\/(?!\/)([\w\-.~@+%/ ]+)((?:[?#][^"'`\\\s]*)?)\2/g;

// One file's text with those addresses relative, or null when it has none. `at`: its path; `has`: whether there's a file
// at a path.
export function unrooted(text: string, at: string, type: string, has: (path: string) => boolean): string | null {
  const named = (raw: string, pages: boolean): [path: string, rest: string] | null => {
    const m = /^([^?#]*)(.*)$/.exec(raw)!;
    let p = m[1];
    try {
      p = decodeURIComponent(p);
    } catch {}
    if (p && has(p)) return [p, m[2]];
    if (!pages) return null;
    p = p.replace(/\/+$/, "");
    const page = [p ? `${p}/${ARTIFACT_INDEX}` : ARTIFACT_INDEX, `${p}.html`].find(has);
    return page ? [page, m[2]] : null;
  };
  const css = (s: string) => s.replace(CSS_URL, (all, open, raw) => ((n) => (n ? `${open}${relativeTo(at, n[0])}${n[1]}` : all))(named(raw, false)));
  const js = (s: string) =>
    s
      .replace(STRING, (all, imp, q, raw, rest) => {
        const n = named(raw, false);
        // An import is from the file it's in; any other address, from the page that runs it.
        return n ? `${imp || ""}${q}${relativeTo(imp ? at : ARTIFACT_INDEX, n[0])}${rest}${q}` : all;
      })
      // What Vite makes loads the parts a page needs by a function that puts the root before each one's path.
      .replace(/(\breturn\s*)(["'`])\/\2(\s*\+\s*[\w$]+)/g, (all, r, q, more) => (/modulepreload/.test(s) ? `${r}${q}./${q}${more}` : all));
  const html = (s: string) =>
    s
      .replace(SCRIPT, (_, open, body, close) => `${open}${js(body)}${close}`)
      .replace(STYLE, (_, open, body, close) => `${open}${css(body)}${close}`)
      .replace(ATTR, (all, name, q, raw) => ((n) => (n ? `${name}${q}${relativeTo(at, n[0])}${n[1]}${q}` : all))(named(raw, true)))
      .replace(SRCSET, (all, name, q, list) => `${name}${q}${list.replace(/(^|,\s*)\/(?!\/)([^\s,]+)/g, (x: string, sep: string, raw: string) => ((n) => (n ? `${sep}${relativeTo(at, n[0])}${n[1]}` : x))(named(raw, false)))}${q}`);
  if (!/["'`(=,\s]\//.test(text)) return null;
  const out = /^text\/html/.test(type) ? html(text) : /^text\/css/.test(type) ? css(text) : /^text\/javascript/.test(type) ? js(text) : text;
  return out === text ? null : out;
}
