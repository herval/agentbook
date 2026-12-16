// Slides (design/unified-artifacts.md, "Slides"): an app whose files are a deck, to page through, present and change by
// hand. What makes an artifact one is its deck.json:
//
//   { "title": "Q3", "order": ["cover", "plan"], "size": "16:9", "faces": { "inter": { "family": "Inter",
//     "href": "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap" } } }
//
// Each slide is slides/<id>.html, one <section id="<id>"> on a canvas of 1920 × 1080 (1440 × 1080 when the size is 4:3),
// and deck.css has the rules they share. It's the shape claude.ai's Slides have (under project/), so one from there
// needs only its addresses changed. What a slide, deck.css or a face names by a path is named from the deck's root,
// whatever file it's in (deckPath).
//
// Its index.html is ours: a page with the deck's fonts, which the server puts the slides and the viewer in as it serves
// it (server/deck-frame.ts, web/deck/).
//
// Plain text, no Node and no DOM here: agentbook-cli, the server and the page read it alike.

import { artifactPath } from "./artifacts.ts";

export const DECK_JSON = "deck.json";
export const DECK_CSS = "deck.css";
export const SLIDES_MAX = 500;
const SLIDE_FILE = /^slides\/([A-Za-z0-9_-]{1,64})\.html$/;
export const slideFile = (id: string): string => `slides/${id}.html`;
export const slideId = (file: string): string | null => SLIDE_FILE.exec(file)?.[1] ?? null;

export interface Face {
  family: string;
  // A Google Fonts stylesheet, or the deck's own files.
  href?: string;
  files?: { src: string; weight?: string; style?: string; stretch?: string }[];
}
export interface DeckSays {
  title: string;
  size: [number, number];
  // Its slides, in order: those deck.json names, then any other slide file there is.
  slides: string[];
  faces: Face[];
  // It has rules they share and steps of the fragment kind. One with neither has styles in the slides alone, with
  // data-build-in for its steps, as claude.ai's older decks do.
  inline: boolean;
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const said = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
export const FONT_CSS = /^https:\/\/fonts\.googleapis\.com\/css2\?[^\s"'<>]{1,1024}$/;

// Where a path a slide names is, from the deck's root: "/_blob/x.png", "../_blob/x.png", "_blob/x.png" and claude.ai's
// "project/_blob/x.png" are one file. Null for an address of another kind (https:, data:, #a-slide).
export function deckPath(ref: string): string | null {
  let s = ref.trim();
  if (!s || /^([a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(s)) return null;
  try {
    s = decodeURIComponent(s.replace(/[?#].*$/, ""));
  } catch {}
  return artifactPath(s.replace(/^(\.{0,2}\/)+/, "").replace(/^project\//, ""));
}

export function facesOf(deck: Record<string, unknown>): Face[] {
  const out: Face[] = [];
  for (const f of isObj(deck.faces) ? Object.values(deck.faces) : []) {
    if (!isObj(f)) continue;
    const family = said(f.family, 60).trim();
    if (!/^[\p{L}][\p{L}\p{N} _-]*$/u.test(family)) continue;
    if (typeof f.href === "string" && FONT_CSS.test(f.href)) out.push({ family, href: f.href });
    else {
      const files = (Array.isArray(f.files) && f.files.length ? f.files : f.src ? [f] : [])
        .filter(isObj)
        .map((x) => ({ src: deckPath(said(x.src, 400)) || "", ...(x.weight ? { weight: said(x.weight, 20) } : {}), ...(x.style ? { style: said(x.style, 20) } : {}), ...(x.stretch ? { stretch: said(x.stretch, 20) } : {}) }))
        .filter((x) => x.src);
      if (files.length) out.push({ family, files: files.slice(0, 24) });
    }
  }
  return out.slice(0, 32);
}

// What its deck.json says, with the slides there are among `paths`; or what's wrong with it.
export function deckSays(text: string, paths: string[]): DeckSays | { error: string } {
  let deck: unknown;
  try {
    deck = JSON.parse(text);
  } catch (e) {
    return { error: `${DECK_JSON} isn't JSON: ${(e as Error).message}` };
  }
  if (!isObj(deck)) return { error: `${DECK_JSON} is an object: { "title": "Q3", "order": ["cover", "plan"] }.` };
  const there = paths.map(slideId).filter((id): id is string => !!id);
  const have = new Set(there);
  const order = Array.isArray(deck.order) ? [...new Set(deck.order.map(String))] : [];
  const size = said(deck.size, 10).replace(/\s/g, "");
  return {
    title: said(deck.title, 120).trim(),
    size: size === "4:3" ? [1440, 1080] : [1920, 1080],
    slides: [...order.filter((id) => have.has(id)), ...there.filter((id) => !order.includes(id)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }))],
    faces: facesOf(deck),
    inline: !deck.format && !paths.includes(DECK_CSS),
  };
}

// What's wrong with a deck's files as they'd be saved, or null. `read`: a file's text, null when its bytes aren't here.
export function deckProblem(text: string, paths: string[], read: (path: string) => string | null): string | null {
  const says = deckSays(text, paths);
  if ("error" in says) return says.error;
  const size = (JSON.parse(text) as { size?: unknown }).size;
  if (size != null && !/^(16:9|4:3)$/.test(String(size).replace(/\s/g, ""))) return `${DECK_JSON}'s size is "16:9" or "4:3".`;
  const odd = paths.filter((p) => /^slides\//.test(p) && /\.html?$/.test(p) && !slideId(p));
  if (odd.length) return `${odd.slice(0, 4).join(", ")}: a slide's file is slides/<id>.html, and an id is letters, digits, _ and - (64 at most).`;
  if (!says.slides.length) return `A deck needs a slide: slides/cover.html, with one <section id="cover">, named in ${DECK_JSON}'s order.`;
  if (says.slides.length > SLIDES_MAX) return `A deck holds up to ${SLIDES_MAX} slides; that's ${says.slides.length}.`;
  const order = (JSON.parse(text) as { order?: unknown }).order;
  const gone = (Array.isArray(order) ? order.map(String) : []).filter((id) => !says.slides.includes(id));
  if (gone.length) return `${DECK_JSON}'s order names ${gone.slice(0, 6).join(", ")}${gone.length > 6 ? `, and ${gone.length - 6} more` : ""}, with no file in slides/.`;
  for (const id of says.slides) {
    const html = read(slideFile(id));
    const n = html == null ? 1 : (withoutEmbeds(html).match(/<section\b/gi) || []).length;
    if (n !== 1) return `${slideFile(id)} has ${n ? `${n} <section>s` : "no <section>"}: a slide's file is one <section id="${id}">, and nothing around it.`;
  }
  return null;
}
// A slide without its live pieces, whose pages are their own.
const withoutEmbeds = (html: string) => html.replace(/<x-embed\b[\s\S]*?<\/x-embed>/gi, "").replace(/<!--[\s\S]*?-->/g, "");

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
const plain = (html: string) =>
  html
    .replace(/<br\b[^>]*>|<\/(p|h[1-6]|li|div|td|th|tr)>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => (e[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, (/^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10)) || 32)) : (ENTITIES[e.toLowerCase()] ?? all)))
    .replace(/\s+/g, " ")
    .trim();
const shown = (html: string) => withoutEmbeds(html).replace(/<(aside|svg|style|script|template)\b[\s\S]*?<\/\1>/gi, " ");
// What a slide is called: its first heading, else its first words, else its place.
export function slideName(html: string, n: number): string {
  const body = shown(html);
  for (const m of body.matchAll(/<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const t = plain(m[2]);
    if (t) return t.slice(0, 80);
  }
  for (const m of body.matchAll(/<(p|li|td|th|div|h[4-6])\b[^>]*>([^<]+)/gi)) {
    const t = plain(m[2]);
    if (/[\p{L}\p{N}]/u.test(t)) return t.slice(0, 80);
  }
  return `Slide ${n}`;
}
// Its words, and what its speaker says: what search finds a deck by.
export const slideWords = (html: string): string => plain(withoutEmbeds(html).replace(/<(svg|style|script|template)\b[\s\S]*?<\/\1>/gi, " "));

/* ---------- its index.html ---------- */

export const DECK_MARK = "<!-- agentbook's slides viewer -->";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
const LINK = /<link rel="stylesheet" href="([^"]*)" data-web="([^"]*)">/g;
// The page kept as its index.html: its title and its fonts' stylesheets, which a write takes in from the web
// (server/artifact-web.ts). `was`: the one it has, whose copies of the same stylesheets are kept.
export function deckShell(says: DeckSays, was = ""): string {
  const had = new Map([...(was.startsWith(DECK_MARK) ? was : "").matchAll(LINK)].map((m) => [m[2], m[1]]));
  const links = [...new Set(says.faces.map((f) => f.href).filter((h): h is string => !!h))].map((href) => `<link rel="stylesheet" href="${had.get(esc(href)) || esc(href)}" data-web="${esc(href)}">`);
  return `${DECK_MARK}
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(says.title || "Slides")}</title>
${links.join("\n")}
</head><body><p id="deck-old">Update agentbook to open these slides.</p></body></html>
`;
}
