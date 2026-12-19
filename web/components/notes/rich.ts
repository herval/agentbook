// The blocks of a doc that aren't a line of words: its tables, pictures, players, files and list of headings, as the HTML the editor
// draws (editor.tsx's noteBlockHtml), and where a picture of its is. A table's cells are boxes of their own (.tc), typed
// in as a block's words are.
import type { Block } from "../../lib/notes-md.ts";
import { esc } from "../../lib/format.ts";
import { heightOf } from "../../lib/live-frames.ts";
import { iconHtml } from "./html.ts";

// A doc's own file (files/flow.svg, uploaded to it or imported with it) at its address; anything else as it is, the
// web's and this page's only.
export function docSrc(id: string, src: string): string {
  const own = /^files\/([\w.-]+)$/.exec(src || "");
  if (own) return `/api/notes/${encodeURIComponent(id)}/files/${encodeURIComponent(own[1])}`;
  return /^(https?:\/\/|\/api\/files\/)/i.test(src || "") ? src : "";
}

// The cells a span covers, which aren't drawn.
export function coveredCells(b: Block): Set<string> {
  const out = new Set<string>();
  for (const [at, [w, h]] of Object.entries(b.spans || {})) {
    const [r, c] = at.split(",").map(Number);
    for (let i = r; i < r + h; i++) for (let j = c; j < c + w; j++) if (i !== r || j !== c) out.add(`${i},${j}`);
  }
  return out;
}
export function tableHtml(b: Block, i: number, { ro, words }: { ro: boolean; words: (md: string) => string }): string {
  // `words`: a cell's, lists and code among them (notes-md.ts's cellHtml).
  const rows = b.rows || [[""]];
  const n = rows[0].length;
  const gone = coveredCells(b);
  const cell = (r: number, c: number) => {
    const at = `${r},${c}`;
    if (gone.has(at)) return "";
    const [w, h] = b.spans?.[at] || [1, 1];
    const tag = r ? "td" : "th";
    return `<${tag}${w > 1 ? ` colspan="${w}"` : ""}${h > 1 ? ` rowspan="${h}"` : ""}${b.fills?.[at] ? ` data-c="${esc(b.fills[at])}"` : ""}${b.align?.[c] ? ` style="text-align:${b.align[c]}"` : ""}><div class="tc" contenteditable="${!ro}" spellcheck="true" data-r="${r}" data-c="${c}">${words(rows[r][c])}</div></${tag}>`;
  };
  const cols = b.widths?.some(Boolean) ? `<colgroup>${b.widths.map((w) => `<col${w ? ` style="width:${w}px"` : ""}>`).join("")}</colgroup>` : "";
  const add = ro ? "" : `<button class="tb-add tb-add--c" type="button" data-tb-col="${i}" title="Add a column" aria-label="Add a column">${iconHtml("plus")}</button><button class="tb-add tb-add--r" type="button" data-tb-row="${i}" title="Add a row" aria-label="Add a row">${iconHtml("plus")}</button>`;
  return `<div class="nb-table" contenteditable="false"><div class="nb-table-in"><table${cols ? ' class="is-set"' : ""}>${cols}<tbody>${rows.map((_, r) => `<tr>${Array.from({ length: n }, (_, c) => cell(r, c)).join("")}</tr>`).join("")}</tbody></table></div>${add}</div>`;
}
// A figure that draws itself, or one that can be used (an .html file of the doc's), is a live block: it goes in a frame
// that has no network and nothing of this page's (server/live-block.ts), which the editor puts in its place
// (figuresOn). Anything else is a picture.
export const isFigure = (b: Block) => b.t === "img" && /^files\/[\w.-]+\.html?$/i.test(b.src || "");
// A video or a sound of the doc's, or a link to one: played where it is.
const plays = (b: Block): "video" | "audio" | "" => (b.t !== "img" ? "" : /\.(mp4|webm|mov|m4v)$/i.test(b.src || "") ? "video" : /\.(mp3|m4a|wav|ogg|aac)$/i.test(b.src || "") ? "audio" : "");
// What's drawn on its own and stays put as the words around it are drawn again: a figure, a player.
export const staysPut = (b: Block) => isFigure(b) || !!plays(b);
// A file of the doc's, to save: its name, as the doc calls it, and how big it is.
export function fileHtml(b: Block, id: string, size: string): string {
  const name = b.href!.slice("files/".length);
  const kind = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1] || "file";
  return `<a class="nb-file" href="${esc(docSrc(id, b.href!))}?download=1" download contenteditable="false" draggable="false" title="Save ${esc(b.label || name)}"><span class="nb-file-k">${esc(kind.toUpperCase())}</span><span class="nb-file-n">${esc(b.label || name)}</span>${size ? `<small>${esc(size)}</small>` : ""}${iconHtml("download")}</a>`;
}
export const figureFile = (b: Block) => b.src.slice("files/".length);
export const figureKey = (id: string, file: string) => `note:${id}/${file}`;
export function imgHtml(b: Block, i: number, { ro, id, pics }: { ro: boolean; id: string; pics: (url: string) => string }): string {
  const url = docSrc(id, b.src);
  const src = url.startsWith("http") ? pics(url) : url;
  const data = b.data ? docSrc(id, b.data) : "";
  if (isFigure(b))
    return `<figure class="nb-img nb-img--fig${b.at ? ` is-${b.at}` : ""}" contenteditable="false"${b.width ? ` style="width:${b.width}px"` : ""}><div class="nb-fig" data-fig="${esc(figureFile(b))}" data-title="${esc(b.alt || "Figure")}" style="height:${heightOf(figureKey(id, figureFile(b)), 280)}px"></div>${ro ? "" : `<span class="nb-size" data-nb-size="${i}" title="Drag to resize it"></span>`}${capHtml(b, i, ro, data)}</figure>`;
  const player = src ? plays(b) : "";
  if (player)
    return `<figure class="nb-img nb-img--${player}${b.at ? ` is-${b.at}` : ""}" contenteditable="false"${b.width ? ` style="width:${b.width}px"` : ""}><${player} src="${esc(url)}" controls preload="metadata"${player === "video" ? " playsinline" : ""}></${player}>${ro || player === "audio" ? "" : `<span class="nb-size" data-nb-size="${i}" title="Drag to resize it"></span>`}${capHtml(b, i, ro, data)}</figure>`;
  const img = src ? `<img src="${esc(src)}" alt="${esc(b.alt || "")}" loading="lazy" draggable="false">` : `<span class="nb-nopic">${iconHtml("image")}${esc(b.alt || "A picture that isn't here")}</span>`;
  return `<figure class="nb-img${b.at ? ` is-${b.at}` : ""}" contenteditable="false"${b.width ? ` style="width:${b.width}px"` : ""}>${src ? `<a href="${esc(src)}" target="_blank" rel="noopener" draggable="false">${img}</a>` : img}${ro || !src ? "" : `<span class="nb-size" data-nb-size="${i}" title="Drag to resize it"></span>`}${capHtml(b, i, ro, data)}</figure>`;
}
const capHtml = (b: Block, i: number, ro: boolean, data: string) => (ro && !b.alt && !data ? "" : `<figcaption><span class="ncap" contenteditable="${!ro}" data-ncap="${i}" data-ph="Add a caption">${esc(b.alt || "")}</span>${data ? `<a href="${esc(data)}?download=1" download>Numbers</a>` : ""}</figcaption>`);
// The doc's headings, each going to its own.
export function tocHtml(blocks: Block[], words: (md: string) => string): string {
  const heads = blocks.map((b, i) => ({ b, i })).filter(({ b }) => /^h[123]$/.test(b.t) && b.md);
  return `<nav class="nb-toc" contenteditable="false" aria-label="Contents">${heads.length ? heads.map(({ b, i }) => `<button type="button" data-toc="${i}" class="is-${b.t}">${words(b.md).replace(/<a [^>]*>|<\/a>/g, "")}</button>`).join("") : '<span class="muted">Headings you write show here.</span>'}</nav>`;
}
