// A dashboard with a layout of its own, as its frame gets it (plugin/shared/dash-page.ts says how it's kept): its
// index.html is the inside of a page, which is put in a document here with what its scripts draw with (web/dash/: the
// `dash` object, d3 and the colours), and its dashboard.json. A whole document of its own stays one.
//
// Its scripts are marked as ours to run (type text/x-dash): the runtime runs each in order, once the page is in place,
// in a scope of its own. One that isn't JavaScript (JSON, a template) or is a module stays as it is.

import { DASH_JSON, dashSays } from "../plugin/shared/dash-page.ts";
import { webAssets } from "./web-assets.ts";

// Where the runtime's files are, beside the dashboard's own: a file of its can't have the name.
export const DASH_DIR = "_dash/";
export async function dashAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${DASH_DIR}dash.js` && path !== `${DASH_DIR}dash.css`) return null;
  return (await webAssets()).get(`dash/${path.slice(DASH_DIR.length)}`) || null;
}

const JS = /^(text|application)\/(javascript|ecmascript|x-javascript|babel)$/i;
const marked = (html: string) =>
  html.replace(/<script\b([^>]*)>/gi, (all, at: string) => {
    const type = at.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    const is = (type ? (type[1] ?? type[2] ?? type[3]) : "").trim();
    if (is && !JS.test(is)) return all;
    return `<script type="text/x-dash"${type ? at.replace(type[0], "") : at}>`;
  });

// Its page (`html`) with its dashboard.json (`json`) and the runtime. One whose dashboard.json can't be read is served
// as it is, as an app is.
export function dashDocument(html: string, json: string, title: string): string {
  if ("error" in dashSays(json)) return html;
  const data = json.replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const head = `<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${DASH_DIR}dash.css"><script type="application/json" id="agentbook-dash" data-from="${DASH_JSON}">${data}</script><script src="${DASH_DIR}dash.js"></script>`;
  const own = marked(html);
  const at = own.match(/<head(\s[^>]*)?>/i) || own.match(/<html(\s[^>]*)?>/i);
  if (at) return `${own.slice(0, at.index! + at[0].length)}${head}${own.slice(at.index! + at[0].length)}`;
  const name = title.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${head}<title>${name}</title></head><body><div id="dash-root">${own}</div></body></html>`;
}
