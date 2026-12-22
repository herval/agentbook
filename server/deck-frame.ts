// A deck as its frame gets it (plugin/shared/deck.ts says how it's kept): its index.html, which has its fonts, with its
// slides, its deck.css and the viewer (web/deck/) put in as it's served, so a deck opens in one request and every deck
// has the newest viewer. And a deck in one file (Download), which opens from a disk and presents with no network.

import { DECK_CSS, DECK_JSON, deckPath, deckSays, deckShell, slideFile } from "../plugin/shared/deck.ts";
import { TOKENS_CSS, cssFrom, followsIn } from "../plugin/shared/design-system.ts";
import { RELIC_JSON } from "../plugin/shared/relic.ts";
import type { ArtifactFiles } from "../plugin/shared/types.ts";
import { webAssets } from "./web-assets.ts";

// Where the viewer's files are, beside the deck's own: a file of its can't have the name.
export const DECK_DIR = "_deck/";
export async function deckAsset(path: string): Promise<{ type: string; body: Buffer } | null> {
  if (path !== `${DECK_DIR}deck.js` && path !== `${DECK_DIR}deck.css`) return null;
  return (await webAssets()).get(`deck/${path.slice(DECK_DIR.length)}`) || null;
}

type Read = (path: string) => Buffer | null;
// What the viewer reads: the deck's text files, and the sha of each, which a save says it replaces.
export interface DeckData {
  deck: string;
  css: string;
  slides: { id: string; html: string }[];
  shas: Record<string, string>;
  // The CSS of the design system it follows, under its own: a deck loads no stylesheet by itself.
  system?: string;
  // In a deck in one file, each picture, font and clip by its path, as data.
  files?: Record<string, string>;
}
function dataOf(files: ArtifactFiles, read: Read): { data: DeckData; says: Exclude<ReturnType<typeof deckSays>, { error: string }> } | null {
  const text = (path: string) => (files[path] ? (read(path)?.toString("utf8") ?? "") : "");
  const says = deckSays(text(DECK_JSON), Object.keys(files));
  if ("error" in says) return null;
  const own = [DECK_JSON, ...says.slides.map(slideFile)];
  const follows = followsIn(files[RELIC_JSON] ? text(RELIC_JSON) : null);
  const system = follows && cssFrom(text(`${follows.files}/${TOKENS_CSS}`), follows.files);
  return { says, data: { ...(system ? { system } : {}), deck: text(DECK_JSON), css: text(DECK_CSS), slides: says.slides.map((id) => ({ id, html: text(slideFile(id)) })), shas: Object.fromEntries(own.map((p) => [p, files[p].sha])) } };
}
const inScript = (v: unknown) => JSON.stringify(v).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
// Its page is made again from what it has (a contact's deck comes with theirs), and what's put in goes first.
const withHead = (html: string, head: string) => html.replace(/<head>/i, () => `<head>${head}`);

export function deckDocument(html: string, files: ArtifactFiles, read: Read): string {
  const got = dataOf(files, read);
  if (!got) return html;
  return withHead(deckShell(got.says, html), `<link rel="stylesheet" href="${DECK_DIR}deck.css"><script type="application/json" id="agentbook-deck">${inScript(got.data)}</script><script src="${DECK_DIR}deck.js" defer></script>`);
}

// The deck in one .html: the viewer, its slides, and each file they, deck.css and its fonts name, in it.
export async function deckAlone(html: string, files: ArtifactFiles, read: Read): Promise<string> {
  const got = dataOf(files, read);
  if (!got) return html;
  const data = (path: string): string | null => {
    const b = files[path] && read(path);
    return b ? `data:${files[path].type.split(";")[0]};base64,${b.toString("base64")}` : null;
  };
  const named = new Set<string>();
  const texts = [got.data.css, got.data.system || "", ...got.data.slides.map((s) => s.html)];
  for (const t of texts) for (const m of t.matchAll(/(?:\b(?:src|href|poster|data-video)\s*=\s*|url\(\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'<>)]+))/gi)) named.add(deckPath(m[1] ?? m[2] ?? m[3] ?? "") || "");
  for (const f of got.says.faces) for (const x of f.files || []) named.add(x.src);
  got.data.files = {};
  for (const p of named) {
    const d = p ? data(p) : null;
    if (d) got.data.files[p] = d;
  }
  const web = await webAssets();
  const asset = (p: string) => web.get(`deck/${p}`)?.body.toString("utf8") || "";
  // Its fonts' stylesheets, as they were taken in, each font in them as data.
  const css = (path: string) =>
    (read(path)?.toString("utf8") || "").replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (all, ref: string) => {
      const at = path.split("/").slice(0, -1);
      for (const x of ref.split("/")) if (x === "..") at.pop(); else if (x !== ".") at.push(x);
      const d = /^[a-z]+:/i.test(ref) ? null : data(at.join("/"));
      return d ? `url("${d}")` : all;
    });
  const body = deckShell(got.says, html).replace(/<link rel="stylesheet" href="([^"]*)"[^>]*>/g, (all, href: string) => (files[href] ? `<style>${css(href).replace(/<\/style/gi, "<\\/style")}</style>` : all));
  return withHead(body, `<style>${asset("deck.css").replace(/<\/style/gi, "<\\/style")}</style><script type="application/json" id="agentbook-deck">${inScript(got.data)}</script>`).replace(/<\/body>/i, () => `<script>${asset("deck.js").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--")}</script></body>`);
}
