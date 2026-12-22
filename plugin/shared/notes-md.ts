// Notes: a note is markdown, and the page edits it a block at a time, one block for each
// paragraph, heading, list item, to-do, quote, callout, code block or divider. This is the markdown side of that,
// shared by the page (web/) and the server (notes.ts): markdown into blocks and back, an agent's suggestions
// laid over the text, and the plain words of a note.
//
// A block is { t, md } and, by its kind: done (a to-do), emoji (a callout), lang (code), depth (how far a list
// item is in, 0 to 3), toggle (a bullet that folds what's under it), href and label (a note inside this one). `md` is
// the block's inline markdown; code keeps its text as it is.
//
// What markdown has no words for is written so it still reads as markdown (design/unified-artifacts.md):
// - a table is GFM's; its columns' widths, its coloured cells and the ones that span others go on a line under it:
//   {: widths="200,120" fills="1,2:green" spans="0,0:2x1"} (rows from 0, the header's; columns from 0);
// - a picture is ![alt](src), with {width=336 align=center data=rows.json} right after it when it has any of those;
// - "- > text" is a toggle; "[^1]" a footnote, and "[^1]: text" what it says; an empty ```toc block, the headings;
// - [[2026-12-15]] is a date, and [[Status: Done]] a choice, whose choices and colours a ```choices block lists, a line
//   each: "Status: To do | Doing:blue | Done:green";
// - <u>, <sup>, <sub>, <mark> and <span data-c="red"> (or <mark data-c="green">) for how words look.
// - a formula is TeX, in a ```math block (or between $$ lines) or between $ signs in a line; a ```mermaid block is drawn
//   as its diagram;
// - [Report.pdf](files/report.pdf), alone on its line, is a file of the doc's to open or save; ![Demo](files/demo.mp4), a
//   video or a sound to play;
// - a ```ask block is a question with a button that puts it to an agent;
// - {: align=center} (or right) on the line under a paragraph, a heading, a quote or a callout sets it there;
// - in a table's cell, a line that starts "- ", "1. " or "- [ ] " is an item of a list, and ``` around some, code (a cell's
//   lines are apart by <br>). Lists in a cell written as HTML (<ul><li data-checked="true">) are read as those.
// Anything else markdown has that a block can't edit (raw HTML, say) is "raw": shown as markdown shows it, and changed
// in the note's markdown.

export const KINDS = ["p", "h1", "h2", "h3", "todo", "ul", "ol", "quote", "callout", "code", "hr", "sub", "table", "img", "fn", "toc", "choices", "file", "ask", "raw"];
export interface Block {
  t: string;
  md?: string;
  done?: boolean;
  emoji?: string;
  lang?: string;
  depth?: number;
  href?: string;
  label?: string;
  toggle?: boolean;
  // A table: its rows, the header's first, each cell inline markdown; how each column is set, and each cell's colour and
  // how many columns and rows it spans, by "row,column".
  rows?: string[][];
  align?: ("" | "left" | "center" | "right")[];
  widths?: number[];
  fills?: Record<string, string>;
  spans?: Record<string, [number, number]>;
  // A picture: where it is, what it shows, how wide, where in the column, and the file with the numbers it's drawn from.
  // `at` is where a paragraph's or a heading's words are set too.
  src?: string;
  alt?: string;
  width?: number;
  at?: "" | "center" | "right";
  data?: string;
}
// The colours words, cells and choices may have.
export const COLORS = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
const colour = (v: unknown): string => ((c) => (c === "grey" ? "gray" : COLORS.includes(c) ? c : ""))(String(v || "").toLowerCase());
// An agent's suggestion: the words it changes (`find`, as the markdown has them) and what it puts there.
export interface Suggestion {
  id: string;
  find: string;
  replace: string;
  nth?: number;
}
const LIST = new Set(["ul", "ol", "todo"]);
const EMOJI = /^\p{Extended_Pictographic}(?:\ufe0f|\u200d\p{Extended_Pictographic})*/u;

// A suggestion, laid over the markdown it changes: these characters never come from typing or from an agent
// (the server takes them out of what it's given), so the page can tell a suggestion from the words around it.
export const SG = { open: "\u0001", mid: "\u0002", to: "\u0003", end: "\u0004" };
const SG_STRIP = /[\u0001-\u0004]/g;
export const cleanText = (s: unknown): string => String(s ?? "").replace(SG_STRIP, "").replace(/\r\n?/g, "\n");

/* ---------- tables and pictures ---------- */

// A table's row as its cells: "\|" is a bar in one, and <br> a new line in it.
const cellsOf = (l: string): string[] => {
  const s = l.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1");
  return s.split(/(?<!\\)\|/).map((c) => cellLines(c.trim().replace(/\\\|/g, "|")).replace(/<br\s*\/?>/gi, "\n"));
};
// A cell whose lists, to-dos and code are HTML (ChatGPT's pages write them so), as lines of markdown.
const CHARS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescaped = (s: string): string => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, d, x, name) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, d ? Number(d) : parseInt(x, 16))) : (CHARS[name.toLowerCase()] ?? all)));
function cellLines(c: string): string {
  if (!/<(?:ul|ol|li|p|pre)\b/i.test(c)) return c;
  const kept: string[] = [];
  let s = c.replace(/<pre\b[^>]*>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, at, code) => {
    kept.push(`\`\`\`${/language-([\w+#.-]+)/.exec(at)?.[1] || ""}\n${unescaped(code.replace(/<br\s*\/?>/gi, "\n")).trimEnd()}\n\`\`\``);
    return `\n\u0005${kept.length - 1}\u0006\n`;
  });
  const lists: string[] = [];
  s = s.replace(/<(\/?)(ul|ol|li|p|h[1-6]|blockquote|hr)\b([^>]*)>/gi, (_, end, tag, at) => {
    const t = tag.toLowerCase();
    if (t === "ul" || t === "ol") {
      if (end) lists.pop();
      else lists.push(t === "ol" ? "1. " : "- ");
      return "";
    }
    if (t !== "li") return end || t === "hr" ? "\n" : "";
    if (end) return "\n";
    const done = /data-checked="(true|false)"/.exec(at)?.[1];
    return `\n${"  ".repeat(Math.max(0, lists.length - 1))}${done ? `- [${done === "true" ? "x" : " "}] ` : lists[lists.length - 1] || "- "}`;
  });
  return s.replace(/[ \t]*\n\s*\n+/g, "\n").replace(/((?:^|\n)\s*(?:- (?:\[[ x]\] )?|1\. ))\s*\n/g, "$1").replace(/^\n+|\n+$/g, "").replace(/\u0005(\d+)\u0006/g, (_, i) => kept[i]);
}
const cellMd = (c: string): string => unlay(c).replace(/\|/g, "\\|").replace(/\n/g, "<br>").trim();
const ATTRS = /^\s*\{:\s*(.*?)\s*\}\s*$/;
const attr = (s: string, name: string): string => new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|(\\S+))`).exec(s)?.slice(1).find((x) => x != null) || "";
const pairs = (s: string): [string, string][] => s.split(/\s+/).map((x) => /^(\d+,\d+):(.+)$/.exec(x)).filter(Boolean).map((m) => [m[1], m[2]]);
// GFM's table (a row, a line of dashes, more rows), and what its {: …} line says; null when it isn't one.
function tableOf(lines: string[], more: string): Block | null {
  const dashes = lines[1] ? cellsOf(lines[1]) : [];
  if (lines.length < 2 || !dashes.length || !dashes.every((c) => /^:?-+:?$/.test(c))) return null;
  // A suggestion that reaches past one cell can't be shown in them: the table is drawn without it.
  const whole = lines.every((l) => cellsOf(l).every((c) => (c.match(/\u0001/g) || []).length === (c.match(/\u0004/g) || []).length));
  const rows = [lines[0], ...lines.slice(2)].map((l) => cellsOf(whole ? l : unlay(l)));
  const n = Math.max(dashes.length, rows[0].length);
  const b: Block = { t: "table", rows: rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? "")) };
  const align = dashes.map((d) => (/^:-+:$/.test(d) ? "center" : /-:$/.test(d) ? "right" : /^:-/.test(d) ? "left" : "") as "" | "left" | "center" | "right");
  if (align.some(Boolean)) b.align = align;
  const widths = attr(more, "widths").split(",").map(Number);
  if (widths.length === n && widths.every((w) => w >= 0 && w < 4000)) b.widths = widths;
  const fills = pairs(attr(more, "fills")).map(([at, c]) => [at, colour(c)] as const).filter(([, c]) => c);
  if (fills.length) b.fills = Object.fromEntries(fills);
  const spans = pairs(attr(more, "spans")).map(([at, x]) => [at, (/^(\d+)x(\d+)$/.exec(x)?.slice(1).map(Number) || []) as [number, number]] as const).filter(([, x]) => x.length === 2 && x[0] > 0 && x[1] > 0 && x[0] * x[1] > 1);
  if (spans.length) b.spans = Object.fromEntries(spans);
  return b;
}
function tableMd(b: Block): string {
  const rows = b.rows || [[""]];
  const n = rows[0].length;
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const dash = Array.from({ length: n }, (_, i) => ({ left: ":--", center: ":-:", right: "--:" })[b.align?.[i] || ""] || "---");
  const at = (o: Record<string, unknown>, f: (v: never) => string) => Object.entries(o).filter(([k]) => ((x) => x[0] < rows.length && x[1] < n)(k.split(",").map(Number))).map(([k, v]) => `${k}:${f(v as never)}`).join(" ");
  const fills = b.fills ? at(b.fills, (c: string) => c) : "";
  const spans = b.spans ? at(b.spans, ([c, r]: [number, number]) => `${c}x${r}`) : "";
  const more = [b.widths?.some(Boolean) ? `widths="${b.widths.map(Math.round).join(",")}"` : "", fills ? `fills="${fills}"` : "", spans ? `spans="${spans}"` : ""].filter(Boolean).join(" ");
  return [line(rows[0].map(cellMd)), line(dash), ...rows.slice(1).map((r) => line(r.map(cellMd))), ...(more ? [`{: ${more}}`] : [])].join("\n");
}
const IMG = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)(?:\{([^}\n]*)\})?\s*$/;
function imgOf(l: string): Block | null {
  const m = IMG.exec(l);
  if (!m) return null;
  const width = Number(attr(m[3] || "", "width")) || 0;
  const at = attr(m[3] || "", "align");
  const data = attr(m[3] || "", "data");
  return { t: "img", alt: m[1], src: m[2], ...(width > 0 && width < 4097 ? { width: Math.round(width) } : {}), ...(at === "center" || at === "right" ? { at } : {}), ...(data ? { data } : {}) };
}
const imgMd = (b: Block): string => {
  const more = [b.width ? `width=${b.width}` : "", b.at ? `align=${b.at}` : "", b.data ? `data=${b.data}` : ""].filter(Boolean).join(" ");
  return `![${String(b.alt || "").replace(/[[\]\n]/g, " ")}](${b.src})${more ? `{${more}}` : ""}`;
};
// A choice's choices, by its name, from a note's ```choices block: [{ text, color }] in the order they're listed.
export function choicesOf(blocks: Block[]): Record<string, { text: string; color: string }[]> {
  const out: Record<string, { text: string; color: string }[]> = {};
  for (const b of blocks)
    if (b.t === "choices")
      for (const l of String(b.md || "").split("\n")) {
        const m = /^\s*([^:|]{1,40}):\s*(.+)$/.exec(l);
        if (m) out[m[1].trim()] = m[2].split("|").map((x) => /^(.*?)(?::(\w+))?$/.exec(x.trim())).filter((x) => x[1]).map((x) => ({ text: colour(x[2]) ? x[1].trim() : x[0].trim(), color: colour(x[2]) }));
      }
  return out;
}

/* ---------- markdown into blocks, and back ---------- */

export function parseBlocks(md: unknown): Block[] {
  const out: Block[] = [];
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  let para: Block = null;
  const flush = () => { if (para) out.push({ ...para, md: para.md.replace(/( {2,}|\\)$/, "").trimEnd() }); para = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = l.match(/^\s*(```+|~~~+)\s*([\w+#.-]*)\s*$/))) {
      flush();
      const fence = m[1];
      const body: string[] = [];
      while (++i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i]);
      if (m[2] === "toc") out.push({ t: "toc" });
      else if (m[2] === "choices") out.push({ t: "choices", md: body.join("\n") });
      else if (m[2] === "ask" || m[2] === "codex-prompt") out.push({ t: "ask", md: body.join("\n").trim() });
      else out.push({ t: "code", lang: m[2] || "", md: body.join("\n") });
      continue;
    }
    if (!l.trim()) { flush(); continue; }
    // a formula between $$, on lines of their own or around it
    if ((m = l.match(/^\s*\$\$(?:\s*|(.+?)\$\$\s*)$/))) {
      const body: string[] = m[1] ? [m[1].trim()] : [];
      let j = i;
      if (!m[1]) while (++j < lines.length && !/^\s*\$\$\s*$/.test(lines[j])) body.push(lines[j]);
      // One that's never closed is only words.
      if (j < lines.length) {
        flush();
        out.push({ t: "code", lang: "math", md: body.join("\n") });
        i = j;
        continue;
      }
    }
    // where the words over it are set
    const set = ATTRS.exec(l);
    const side = set && attr(set[1], "align");
    if (set && (side === "center" || side === "right")) {
      flush();
      const last = out[out.length - 1];
      if (last && SET.has(last.t)) { last.at = side; continue; }
    }
    // a picture alone on its line, a table (with what its next line says of it); raw HTML is kept as written
    const img = imgOf(l);
    if (img) { flush(); out.push(img); continue; }
    if (/^\s*\|/.test(l) || /^\s*!\[[^\]]*\]\([^)]*\)\s*$/.test(l) || /^\s*<(?!\/?(?:u|mark|sup|sub|span)\b)[a-z!/]/i.test(l)) {
      flush();
      const raw = [l];
      const table = /^\s*\|/.test(l);
      while (table && i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) raw.push(lines[++i]);
      const more = table && i + 1 < lines.length ? ATTRS.exec(lines[i + 1]) : null;
      const t = table ? tableOf(raw, more?.[1] || "") : null;
      if (t && more) i++;
      out.push(t || { t: "raw", md: raw.join("\n") });
      continue;
    }
    if ((m = l.match(/^\[\^([\w-]{1,20})\]:\s?(.*)$/))) { flush(); para = { t: "fn", label: m[1], md: m[2] }; continue; }
    if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/))) { flush(); out.push({ t: `h${Math.min(3, m[1].length)}`, md: m[2] }); continue; }
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push({ t: "hr" }); continue; }
    const depth = (s: string): number => Math.min(3, Math.floor(s.replace(/\t/g, "  ").length / 2));
    if ((m = l.match(/^(\s*)[-*+]\s+\[([ xX])\]\s?(.*)$/))) { flush(); para = { t: "todo", done: m[2] !== " ", depth: depth(m[1]), md: m[3] }; continue; }
    if ((m = l.match(/^(\s*)[-*+]\s+>\s?(.*)$/))) { flush(); para = { t: "ul", toggle: true, depth: depth(m[1]), md: m[2] }; continue; }
    if ((m = l.match(/^(\s*)[-*+]\s+(.*)$/))) { flush(); para = { t: "ul", depth: depth(m[1]), md: m[2] }; continue; }
    if ((m = l.match(/^(\s*)\d+[.)]\s+(.*)$/))) { flush(); para = { t: "ol", depth: depth(m[1]), md: m[2] }; continue; }
    if ((m = l.match(/^\s*>\s?(.*)$/))) {
      flush();
      const body = m[1];
      const em = body.match(EMOJI);
      // "> 💡 text" is a callout; a quote's next lines are the same quote
      const b: Block = em && body.slice(em[0].length).startsWith(" ") ? { t: "callout", emoji: em[0], md: body.slice(em[0].length).trim() } : { t: "quote", md: body };
      while (i + 1 < lines.length && /^\s*>/.test(lines[i + 1]) && !EMOJI.test(lines[i + 1].replace(/^\s*>\s?/, ""))) b.md += "\n" + lines[++i].replace(/^\s*>\s?/, "");
      out.push(b);
      continue;
    }
    // a file of the doc's, alone on its line
    if ((m = l.trim().match(/^\[([^\]]*)\]\((files\/[\w.-]+)\)$/))) { flush(); out.push({ t: "file", label: m[1], href: m[2] }); continue; }
    // a note inside this one: a link to it, alone on its line
    if ((m = l.trim().match(/^\[([^\]]*)\]\(#\/notes\/([\w-]+)\)$/))) { flush(); out.push({ t: "sub", label: m[1], href: m[2] }); continue; }
    // a line goes on with the block before it, a list item's included, unless it starts one
    if (para) {
      const hard = /( {2,}|\\)$/.test(para.md);
      para.md = (hard ? para.md.replace(/( {2,}|\\)$/, "") + "\n" : para.md.trimEnd() + " ") + l.replace(/^\s+/, "");
      continue;
    }
    para = { t: "p", md: l.replace(/^\s+/, "") };
  }
  flush();
  return out;
}

// A block between fences longer than any in it.
const fenced = (lang: string, md: string): string => {
  const f = "`".repeat(Math.max(3, ...[...md.matchAll(/^\s*(`{3,})/gm)].map((m) => m[1].length + 1)));
  return `${f}${lang}\n${md}\n${f}`;
};
// What's set in the middle or on the right, by a line under it.
const SET = new Set(["p", "h1", "h2", "h3", "quote", "callout"]);
const blockMd = (b: Block, n: number): string => `${linesOf(b, n)}${b.at && SET.has(b.t) ? `\n{: align=${b.at}}` : ""}`;
// A block's line(s) in the note's markdown. A soft line break in a block ("\n" in its md) is written as a hard
// break, two spaces and a new line, so it comes back.
function linesOf(b: Block, n: number): string {
  const md = String(b.md ?? "").replace(/\n/g, "  \n" + "  ".repeat(b.depth || 0) + (LIST.has(b.t) ? "  " : ""));
  const pad = "  ".repeat(b.depth || 0);
  switch (b.t) {
    case "h1": return `# ${md}`;
    case "h2": return `## ${md}`;
    case "h3": return `### ${md}`;
    case "ul": return `${pad}- ${b.toggle ? "> " : ""}${md}`;
    case "ol": return `${pad}${n}. ${md}`;
    case "todo": return `${pad}- [${b.done ? "x" : " "}] ${md}`;
    case "quote": return String(b.md ?? "").split("\n").map((l) => `> ${l}`).join("\n");
    case "callout": return `> ${b.emoji || "💡"} ${String(b.md ?? "").split("\n").filter((l, i) => !i || l.trim()).map((l) => (EMOJI.test(l) ? `\u2060${l}` : l)).join("\n> ")}`.replace(/^> (\S+) \u2060/, "> $1 ");
    case "code": return fenced(b.lang || "", b.md ?? "");
    case "hr": return "---";
    case "sub": return `[${b.label || "Untitled"}](#/notes/${b.href})`;
    case "table": return tableMd(b);
    case "img": return imgMd(b);
    case "fn": return `[^${b.label || "1"}]: ${String(b.md ?? "").replace(/\n/g, " ")}`;
    case "toc": return "```toc\n```";
    case "choices": return "```choices\n" + (b.md ?? "") + "\n```";
    case "file": return `[${String(b.label || "").replace(/[[\]\n]/g, " ").trim() || b.href!.slice("files/".length)}](${b.href})`;
    case "ask": return fenced("ask", b.md ?? "");
    case "raw": return b.md ?? "";
    default: return md;
  }
}
export function joinBlocks(blocks: Block[]): string {
  const out: string[] = [];
  const count: number[] = [];
  blocks.forEach((b, i) => {
    if (b.t === "ol") { const d = b.depth || 0; count.length = d + 1; count[d] = (count[d] || 0) + 1; }
    else if (!LIST.has(b.t)) count.length = 0;
    out.push(blockMd(b, count[b.depth || 0] || 1));
    const next = blocks[i + 1];
    if (next) out.push(LIST.has(b.t) && LIST.has(next.t) ? "\n" : "\n\n");
  });
  return out.join("").replace(/\s+$/, "") + "\n";
}

// A selection across blocks, from block `i` to block `j`. `head` and `tail` are what it leaves of those two: with it
// taken out, block i has both, and none of the blocks between are left.
export function cutBlocks(blocks: Block[], i: number, j: number, head: string, tail: string): Block[] {
  return [...blocks.slice(0, i), { ...blocks[i], md: head + tail }, ...blocks.slice(j + 1)];
}
// That selection as markdown. `first` and `last` are what it takes of those two.
export function sliceBlocks(blocks: Block[], i: number, j: number, first: string, last: string): string {
  return joinBlocks(blocks.slice(i, j + 1).map((b, k) => (k === 0 ? { ...b, md: first } : i + k === j ? { ...b, md: last } : b))).trimEnd();
}

/* ---------- inline: markdown into the editor's HTML, and back ---------- */

const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// "@page", "@page/widget", "@note:<id>", "@ws:<id>", or an agent, a thread or a person by name: the page says which are
// chips (chip(token) gives its HTML, or nothing for a token that names nothing).
const TOKEN = /(^|[\s(\u0001\u0002\u0003])@((?:ws|note|group|task):[a-z0-9][a-z0-9-]*|[a-z0-9][\w-]*(?:\/[\w.-]*\w)?)(?![\w/-])/gi;
const SAFE_URL = /^(https?:|mailto:|#\/|files\/[\w.-]+$)/i;
// TeX in a line: $x^2$. As GitHub reads it, so a price isn't one: no space inside the signs, no letter or digit against
// them outside.
const TEX = /(^|[^\\$\w])\$(?![\s$])([^$\n\u0001-\u0004]{1,600}?)(?<![\s\\])\$(?![\w$])/g;

// A date or a choice in the words, and a footnote's number: each a chip, kept as it's written (data-x).
const DATE_CHIP = /\[\[(\d{4}-\d{2}-\d{2})\]\]/g;
const CHOICE_CHIP = /\[\[([^[\]|:\n]{1,40}):\s*([^[\]\n]{1,80})\]\]/g;
const NOTE_REF = /\[\^([\w-]{1,20})\](?!:)/g;
export const dateWords = (d: string): string => {
  const t = new Date(`${d}T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const xchip = (x: string, cls: string, words: string, more = "") => `<span class="dchip ${cls}" contenteditable="false" data-x="${esc(x)}"${more}>${esc(words)}</span>`;

export function inlineHtml(md: unknown, { chip = () => null, sugg = () => "", tone = () => "", file = (href) => href }: { file?: (href: string) => string; chip?: (token: string) => string | null; sugg?: (id: string) => string; tone?: (name: string, value: string) => string } = {}): string {
  const keep: string[] = [];
  const hold = (html: string): string => `\u0005${keep.push(html) - 1}\u0006`;
  let s = String(md ?? "");
  // code spans first: nothing in them is markdown
  s = s.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(TEX, (_, pre, tex) => `${pre}${hold(`<span class="tex" contenteditable="false" data-x="${esc(`$${tex}$`)}" data-tex="${esc(tex)}">${esc(tex)}</span>`)}`);
  s = s.replace(DATE_CHIP, (all, d) => hold(xchip(all, "dchip--date", dateWords(d))));
  s = s.replace(CHOICE_CHIP, (all, name, v) => ((c) => hold(xchip(all, "dchip--choice", v.trim(), `${c ? ` data-c="${c}"` : ""} title="${esc(name.trim())}"`)))(colour(tone(name.trim(), v.trim()))));
  s = s.replace(NOTE_REF, (all, n) => hold(`<sup class="fnr" contenteditable="false" data-x="${esc(all)}">${esc(n)}</sup>`));
  s = s.replace(/\[([^[\]\n]+)\]\(([^)\s]+)\)/g, (all, text, href) => (SAFE_URL.test(href) ? hold(/^files\//.test(href) ? `<a href="${esc(file(href))}" data-h="${esc(href)}">` : `<a href="${esc(href)}">`) + text + hold("</a>") : all));
  s = s.replace(TOKEN, (all, pre, tok) => { const c = chip(tok); return c ? pre + hold(c) : all; });
  s = esc(s);
  // a suggestion laid over the text: what it takes out, then what it puts in
  s = s.replace(/\u0001([\w-]+)\u0002([\s\S]*?)\u0003([\s\S]*?)\u0004/g, (_, id, from, to) => (from ? `<del class="sg" data-s="${id}"${sugg(id)}>${from}</del>` : "") + (to ? `<ins class="sg" data-s="${id}"${sugg(id)}>${to}</ins>` : ""));
  // how words look, where markdown has no mark for it: these tags and no others, with no attribute but a colour of ours
  s = s.replace(/&lt;(u|sup|sub)&gt;([\s\S]*?)&lt;\/\1&gt;/g, "<$1>$2</$1>")
    .replace(/&lt;(mark|span)(?: data-c=&quot;(\w+)&quot;)?&gt;([\s\S]*?)&lt;\/\1&gt;/g, (all, tag, c, inner) => (tag === "mark" || colour(c) ? `<${tag}${colour(c) ? ` data-c="${colour(c)}"` : ""}>${inner}</${tag}>` : all));
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>").replace(/__([^_\n]+?)__/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\w)/g, "$1<i>$2</i>").replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<i>$2</i>")
    .replace(/~~([^~\n]+?)~~/g, "<s>$1</s>").replace(/[\n\u2028]/g, "<br>");
  return s.replace(/\u0005(\d+)\u0006/g, (_, i) => keep[i]);
}

// A cell's lines: as a line's words when that's all they are, else each in a box of its own, which says what it is
// (`data-l`, the mark it starts with in markdown) so it's read back as it was; its bullet, number or tick is drawn.
const ITEM = /^(\s*)(- \[[ xX]\]|[-*+]|\d+[.)])\s+(.*)$/;
export function cellHtml(md: unknown, opts: Parameters<typeof inlineHtml>[1] = {}): string {
  const lines = String(md ?? "").split("\n");
  if (!lines.some((l) => ITEM.test(l) || /^```/.test(l))) return inlineHtml(md, opts);
  const out: string[] = [];
  const count: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const code = /^```([\w+#.-]*)\s*$/.exec(lines[i]);
    if (code) {
      const body: string[] = [];
      while (++i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i]);
      out.push(`<pre class="cl-code" data-lang="${esc(code[1])}" spellcheck="false">${esc(body.join("\n"))}</pre>`);
      continue;
    }
    const m = ITEM.exec(lines[i]);
    const depth = m ? Math.min(3, Math.floor(m[1].length / 2)) : 0;
    if (!m) {
      count.length = 0;
      out.push(`<div class="cl">${inlineHtml(lines[i], opts) || "<br>"}</div>`);
      continue;
    }
    const done = /^- \[([ xX])\]/.exec(m[2])?.[1];
    const ol = /^\d/.test(m[2]);
    count.length = depth + 1;
    count[depth] = ol ? (count[depth] || 0) + 1 : 0;
    const l = `${"  ".repeat(depth)}${done ? `- [${done === " " ? " " : "x"}] ` : ol ? "1. " : "- "}`;
    out.push(`<div class="cl cl--${done ? "todo" : ol ? "ol" : "ul"}${done && done !== " " ? " is-done" : ""}" data-l="${l}" data-n="${done ? (done === " " ? "" : "✓") : ol ? `${count[depth]}.` : "•"}"${depth ? ` style="--depth:${depth}"` : ""}>${inlineHtml(m[3], opts) || "<br>"}</div>`);
  }
  return out.join("");
}

// The editor's HTML back into inline markdown. A suggestion isn't part of the note until it's accepted, so its
// <del> stays as written and its <ins> goes; a comment's shading is only shading.
// node: the editor's DOM, as inlineMd reads it (the server, which has no DOM, checks this file too).
export interface EditorNode {
  nodeType: number;
  nodeValue: string | null;
  textContent: string | null;
  childNodes: Iterable<EditorNode>;
  tagName?: string;
  dataset?: { m?: string; ref?: string; x?: string; c?: string; h?: string; l?: string; lang?: string };
  classList?: { contains(token: string): boolean };
  getAttribute?(name: string): string | null;
}
export function inlineMd(node: EditorNode): string {
  let out = "";
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { out += n.nodeValue.replace(/\u00a0/g, " "); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    // a chip: what it names, as its token
    if (n.dataset?.m || n.dataset?.ref) { out += `@${n.dataset.m || n.dataset.ref}`; continue; }
    if (n.dataset?.x) { out += n.dataset.x; continue; }
    if (tag === "INS" && n.classList.contains("sg")) continue;
    if (tag === "BR") { out += "\n"; continue; }
    if (tag === "PRE") { out += `${out && !out.endsWith("\n") ? "\n" : ""}\`\`\`${n.dataset?.lang || ""}\n${String(n.textContent ?? "").replace(/\n$/, "")}\n\`\`\``; continue; }
    const inner = inlineMd(n);
    if (!inner) continue;
    if (tag === "B" || tag === "STRONG") out += wrap(inner, "**");
    else if (tag === "I" || tag === "EM") out += wrap(inner, "_");
    else if (tag === "S" || tag === "STRIKE" || (tag === "DEL" && !n.classList.contains("sg"))) out += wrap(inner, "~~");
    else if (tag === "CODE") out += "`" + n.textContent + "`";
    else if (tag === "A" && SAFE_URL.test(n.dataset?.h || n.getAttribute("href") || "")) out += `[${inner}](${n.dataset?.h || n.getAttribute("href")})`;
    else if (tag === "U" || tag === "SUP" || tag === "SUB") out += wrap(inner, `<${tag.toLowerCase()}>`, `</${tag.toLowerCase()}>`);
    else if (tag === "MARK") out += wrap(inner, colour(n.dataset?.c) ? `<mark data-c="${colour(n.dataset.c)}">` : "<mark>", "</mark>");
    else if (tag === "SPAN" && colour(n.dataset?.c) && !n.classList.contains("cm")) out += wrap(inner, `<span data-c="${colour(n.dataset.c)}">`, "</span>");
    else if (tag === "DIV" || tag === "P") out += (out && !out.endsWith("\n") ? "\n" : "") + (n.dataset?.l || "") + (n.dataset?.l !== undefined || n.classList?.contains("cl") ? inner.replace(/\n+$/, "").replace(/\n/g, " ") : inner);
    else out += inner;
  }
  return out;
}
// "**x **" isn't bold in markdown: the marks hug the words, and the spaces go outside them
const wrap = (s: string, m: string, end = m): string => { const a = s.match(/^\s*/)[0], z = s.match(/\s*$/)[0], t = s.trim(); return t ? a + m + t + end + z : s; };

/* ---------- suggestions ---------- */

// Where a suggestion's words are in the note: the `nth` place they are, the first when there aren't that many, or -1. It
// names them as they are written, markdown and all.
export function findIn(md: unknown, find: string, nth = 0): number {
  const text = String(md);
  const first = find ? text.indexOf(find) : -1;
  let at = first;
  for (let i = 0; i < nth && at >= 0; i++) at = text.indexOf(find, at + 1);
  return at < 0 ? first : at;
}

// The note's markdown with its open suggestions laid over it, for the page: [{ id, find, replace }] in order, each
// where its words are. One whose words aren't there any more, or overlap one before it, isn't shown
// (`missing`).
export function overlay(md: unknown, suggestions: Suggestion[]): { md: string; missing: string[] } {
  const spots: (Suggestion & { at: number })[] = [];
  const missing: string[] = [];
  for (const s of suggestions) {
    const at = findIn(md, s.find, s.nth);
    if (at < 0 || spots.some((o) => at < o.at + o.find.length && o.at < at + s.find.length)) { missing.push(s.id); continue; }
    spots.push({ ...s, at });
  }
  spots.sort((a, b) => b.at - a.at);
  let out = String(md);
  // a new line in what it puts in stays in its block until it's accepted
  for (const s of spots) out = out.slice(0, s.at) + SG.open + s.id + SG.mid + s.find + SG.to + String(s.replace).replace(/\n/g, "\u2028") + SG.end + out.slice(s.at + s.find.length);
  return { md: out, missing };
}

// The markdown again without what overlay() laid over it.
export const unlay = (md: unknown): string => String(md ?? "").replace(/\u0001[\w-]+\u0002([\s\S]*?)\u0003[\s\S]*?\u0004/g, "$1");

// The same, the way an agent reads it: CriticMarkup, {~~old~>new~~}.
export function critic(md: unknown, suggestions: Suggestion[]): { md: string; missing: string[] } {
  const { md: laid, missing } = overlay(md, suggestions);
  return { md: laid.replace(/\u0001[\w-]+\u0002([\s\S]*?)\u0003([\s\S]*?)\u0004/g, (_, a, b) => (a && b ? `{~~${a}~>${b}~~}` : a ? `{--${a}--}` : `{++${b}++}`)).replace(/\u2028/g, "\n"), missing };
}

// Accepting one: its words, replaced. Null when they aren't there any more.
export function accept(md: string, s: Pick<Suggestion, "find" | "replace" | "nth">): string | null {
  const at = findIn(md, s.find, s.nth);
  return at < 0 ? null : md.slice(0, at) + s.replace + md.slice(at + s.find.length);
}

/* ---------- plain words ---------- */

// A note's words without its markdown, for search and for a line about it.
const plainInline = (md: string): string => String(md || "").replace(DATE_CHIP, (_, d) => dateWords(d)).replace(CHOICE_CHIP, "$2").replace(NOTE_REF, "").replace(TEX, "$1$2").replace(/<\/?(?:u|sup|sub|mark|span)(?: data-c="\w+")?>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`]+/g, "");
export function plainText(md: unknown): string {
  return parseBlocks(md)
    .filter((b) => !["hr", "code", "raw", "toc", "choices"].includes(b.t))
    .map((b) => (b.t === "sub" ? b.label : b.t === "img" ? b.alt : b.t === "file" ? b.label : b.t === "table" ? b.rows.map((r) => r.map(plainInline).join(" ")).join("\n") : plainInline(b.md)))
    .join("\n");
}

// A doc as any markdown reader shows it, for where its own blocks aren't drawn (someone on another agentbook reading
// it, on whatever version theirs is): a date and a choice as their words, how words look and what sizes a table left
// out, and a file of the doc's, whose bytes aren't there, by its name.
export function plainMd(md: unknown): string {
  const out: string[] = [];
  let fence = "";
  let drop = false;
  let ask = false; // a question for an agent is only its words there
  for (const line of String(md ?? "").split("\n")) {
    const f = /^\s*(```+|~~~+)(.*)$/.exec(line);
    if (f && (!fence || (line.trim().startsWith(fence) && !f[2].trim()))) {
      if (!fence) drop = ["toc", "choices"].includes(f[2].trim());
      if (!fence) ask = ["ask", "codex-prompt"].includes(f[2].trim());
      if (!drop && !ask) out.push(line);
      fence = fence ? "" : f[1];
      continue;
    }
    if (fence) {
      if (!drop) out.push(ask ? `> ${line}` : line);
      continue;
    }
    if (ATTRS.test(line)) continue;
    out.push(
      line
        .replace(/^(\s*- )> /, "$1")
        .replace(/\[\[(\d{4}-\d\d-\d\d)\]\]/g, (_, d) => dateWords(d))
        .replace(/\[\[[^\[\]:]+: ([^\[\]]+)\]\]/g, "$1")
        .replace(/<\/?(?:u|sup|sub|mark|span)(?: data-c="\w*")?>/g, "")
        .replace(/!\[([^\]]*)\]\(files\/([^)\s]+)\)(?:\{[^}]*\})?/g, (_, alt, file) => `*(${alt || file}: in the doc)*`)
        .replace(/\[([^\]]*)\]\(files\/([^)\s]+)\)/g, (_, name, file) => `*(${name || file}: in the doc)*`)
        .replace(/(!\[[^\]]*\]\([^)]*\))\{[^}]*\}/g, "$1"),
    );
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
