// Notes: a note is markdown, and the page edits it a block at a time, one block for each
// paragraph, heading, list item, to-do, quote, callout, code block or divider. This is the markdown side of that,
// shared by the page (web/) and the server (notes.ts): markdown into blocks and back, an agent's suggestions
// laid over the text, and the plain words of a note.
//
// A block is { t, md } and, by its kind: done (a to-do), emoji (a callout), lang (code), depth (how many items of a list
// it's in), toggle (a bullet that folds what's under it), href and label (a note inside this one). `md` is the block's
// inline markdown; code keeps its text as it is.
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
// - in a table's cell, a line that starts "- ", "1. " or "- [ ] " is an item of a list (a cell's lines are apart by <br>).
//   ``` around some of them is code: each of those is read as a line of code. Lists in a cell written as HTML
//   (<ul><li data-checked="true">) are read as lines too.
// Anything else markdown has that a block can't edit (raw HTML, say) is "raw": shown as markdown shows it, and changed
// in the note's markdown.

export const KINDS = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "todo", "ul", "ol", "quote", "callout", "code", "hr", "sub", "table", "img", "fn", "toc", "choices", "file", "ask", "raw"];
export interface Block {
  t: string;
  md?: string;
  done?: boolean;
  emoji?: string;
  lang?: string;
  depth?: number;
  // The number a list starts with, on its first item, when that isn't 1.
  start?: number;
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

// What an agent or a page gives, without the few signs no text has a use for.
export const cleanText = (s: unknown): string => String(s ?? "").replace(/[\u0001-\u0004]/g, "").replace(/\r\n?/g, "\n");

/* ---------- tables and pictures ---------- */

// A table's row as its cells: "\|" is a bar in one, and <br> a new line in it.
const cellsOf = (l: string): string[] => {
  const s = l.trim().replace(/^\|/, "").replace(/(^|[^\\])\|$/, "$1");
  return s.split(/(?<!\\)\|/).map((c) => codeLines(cellLines(c.trim().replace(/\\\|/g, "|")).replace(/<br\s*\/?>/gi, "\n")));
};
// A cell's line that's code, between more ` signs than any in it.
const asCode = (l: string): string => {
  const has = new Set([...l.matchAll(/`+/g)].map(([x]) => x.length));
  let n = 1;
  while (has.has(n)) n++;
  const pad = /^`|`$|^ .*\S.* $/.test(l) ? " " : "";
  return "`".repeat(n) + pad + l + pad + "`".repeat(n);
};
// Code between ``` in a cell, where only this app would read it as that, as lines of code.
const CELL_CODE = /(?:^|\||<br\s*\/?>)\s*```[\w+#.-]*\s*(?:<br|\||$)/im;
function codeLines(c: string): string {
  if (!c.includes("```")) return c;
  const out: string[] = [];
  let code = false;
  for (const l of c.split("\n")) {
    if ((code ? /^\s*```\s*$/ : /^\s*```[\w+#.-]*\s*$/).test(l)) code = !code;
    else out.push(code && l.trim() ? asCode(l) : l);
  }
  return out.join("\n");
}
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
const cellMd = (c: string): string => c.replace(/\|/g, "\\|").replace(/\n/g, "<br>").trim();
const ATTRS = /^\s*\{:\s*(.*?)\s*\}\s*$/;
const attr = (s: string, name: string): string => new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|(\\S+))`).exec(s)?.slice(1).find((x) => x != null) || "";
const pairs = (s: string): [string, string][] => s.split(/\s+/).map((x) => /^(\d+,\d+):(.+)$/.exec(x)).filter(Boolean).map((m) => [m[1], m[2]]);
// GFM's table (a row, a line of dashes, more rows), and what its {: …} line says; null when it isn't one.
function tableOf(lines: string[], more: string): Block | null {
  const dashes = lines[1] ? cellsOf(lines[1]) : [];
  if (lines.length < 2 || !dashes.length || !dashes.every((c) => /^:?-+:?$/.test(c))) return null;
  const rows = [lines[0], ...lines.slice(2)].map(cellsOf);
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

// A block as a text has it: its lines and the number of the first, how many columns in that one starts, and how many what's
// in the item around it does (0 in none); the blank lines between the one before it (`prev`) and it. One that was made here
// has only its `b`.
export interface Part {
  b: Block;
  src?: string[];
  line?: number;
  at?: number;
  from?: number;
  gap?: string[];
  prev?: Part;
  // An item with the number of the one before it, as when they're all "1.".
  again?: boolean;
}
// Where the sign of an item is, and where what's in it starts.
interface In {
  at: number;
  in: number;
  // Its number, or the last one's in its list.
  n?: number;
}
const BLANKS = /^[ \t]*/;
// How many columns the blanks at the start of a line take, from column `from` on: a tab goes to the next fourth.
const columns = (l: string, from = 0): number => {
  let n = from;
  for (const c of BLANKS.exec(l)![0]) n += c === "\t" ? 4 - (n % 4) : 1;
  return n - from;
};
const moved = (l: string, by: number): string => (by && l.trim() ? " ".repeat(Math.max(0, columns(l) + by)) + l.replace(BLANKS, "") : l);
const FENCE = /^(`{3,})([^`]*)$|^(~{3,})(.*)$/;
const RULE = /^([-*_])([ \t]*\1){2,}[ \t]*$/;
const SIGN = /^([-*+]|(\d{1,9})[.)])(?:([ \t]+)(.*))?$/;
const DASHES = /^\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const HARD = /( {2,}|\\)$/;
// HTML that starts a block of its own, right under words too.
const HTML = /^<(?:!--|[?]|![a-z]|(?:script|pre|style|textarea)(?:[\s>]|$)|\/?(?:address|article|aside|blockquote|body|center|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:\s|\/?>|$))/i;
// Where what's in the item that `l` starts begins: after its sign and the blanks that follow, or after one of them when
// they're many, or there's nothing after.
const inItem = (l: string): number => {
  const at = columns(l);
  const [, sign, , space = "", body = ""] = SIGN.exec(l.replace(BLANKS, ""))!;
  const wide = columns(space, at + sign.length);
  return at + sign.length + (body.trim() && wide <= 4 ? wide : 1);
};
// A quote's lines, each on a line of its own: markdown would join those that only follow one another.
const quoted = (body: string[]): string[] => {
  let fence = "";
  return body.map((l, i) => {
    const mark = /^\s*(```+|~~~+)/.exec(l)?.[1];
    const inside = !!fence;
    if (mark) fence = !fence ? mark : l.trim().startsWith(fence) ? "" : fence;
    const next = body[i + 1];
    const apart = inside || mark || !next?.trim() || !l.trim() || HARD.test(l) || /^\s*(?:#{1,6}\s|\||\{:|>)/.test(l) || /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|```|~~~|\||\{:|>)/.test(next) || RULE.test(l.trim());
    return apart ? l : `${l.trimEnd()}  `;
  });
};
const QUOTE = /^\s*>\s?/;

// A text's blocks as it has them, and the lines after the last. What's written in a way of ours (between $$, a list in HTML in
// a cell) has its lines the way all of markdown's readers take them.
function read(md: unknown): { parts: Part[]; tail: string[] } {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  const parts: Part[] = [];
  const items: In[] = []; // the items the next line may be in
  let gap: string[] = [];
  let para: Part | null = null; // the words it may go on with
  let i = 0;
  const put = (b: Block, src: string[], at: number, from: number): Part => {
    const p: Part = { b, src, line: i, at, from, gap, prev: parts[parts.length - 1] };
    gap = [];
    parts.push(p);
    return p;
  };
  for (; i < lines.length; i++) {
    const l = lines[i];
    const last = parts[parts.length - 1];
    if (!l.trim()) {
      // An item that says nothing ends here.
      if (para && LIST.has(para.b.t) && !para.b.md) items.pop();
      para = null;
      gap.push(l);
      continue;
    }
    const s = l.replace(BLANKS, "");
    const at = columns(l);
    const inside = (least: (x: In) => number): number => { let n = items.length; while (n && at < least(items[n - 1])) n--; return n; };
    const deep = inside((x) => x.in);
    const from = deep ? items[deep - 1].in : 0;
    const more = deep ? { depth: deep } : {};
    // One of its own, whose lines are these up to `end`, or `src`.
    const block = (b: Block, end = i + 1, src = lines.slice(i, end)) => { items.length = deep; para = null; put({ ...b, ...more }, src, at, from); i = end - 1; };
    // Further in than a block may be: code, where it doesn't go on with words.
    const far = at - from > 3 && !para;
    let m: RegExpExecArray | null;

    if ((m = FENCE.exec(s))) {
      const [mark, info] = [m[1] || m[3], (m[2] ?? m[4]).trim()];
      const closes = new RegExp(`^\\s*${mark[0]}{${mark.length},}\\s*$`);
      let j = i + 1;
      while (j < lines.length && !closes.test(lines[j])) j++;
      const closed = j < lines.length;
      // One that's never closed goes on to the end of what it's in.
      if (!closed && deep) for (j = i + 1; j < lines.length && (!lines[j].trim() || columns(lines[j]) >= from); ) j++;
      const body = lines.slice(i + 1, j);
      // Lines that aren't as far in as the item would end it.
      const least = Math.min(...body.filter((x) => x.trim()).map((x) => columns(x)));
      const by = least < from ? at - least : 0;
      const code = body.map((x) => moved(moved(x, by), -at)).join("\n");
      const [word] = info.split(/\s/);
      const ours = word === "codex-prompt" ? "ask" : /^(?:latex|tex|katex)$/.test(word) ? "math" : "";
      const b: Block = word === "toc" ? { t: "toc" } : word === "choices" ? { t: "choices", md: code } : ours === "ask" || word === "ask" ? { t: "ask", md: code.trim() } : { t: "code", lang: ours || info, md: code };
      block(b, closed ? j + 1 : j, [ours ? l.replace(info, ours) : l, ...body.map((x) => moved(x, by)), ...(closed ? [lines[j]] : [])]);
      continue;
    }
    // a formula between $$, on lines of their own or around it
    if ((m = /^\$\$(?:\s*|(.+?)\$\$\s*)$/.exec(s))) {
      let j = i;
      if (!m[1]) while (++j < lines.length && !/^\s*\$\$\s*$/.test(lines[j]));
      // One that's never closed is only words.
      if (j < lines.length) {
        const body = m[1] ? [m[1].trim()] : lines.slice(i + 1, j).map((x) => moved(x, -at));
        const pad = " ".repeat(at);
        block({ t: "code", lang: "math", md: body.join("\n") }, j + 1, fenced("math", body.join("\n")).split("\n").map((x) => (x ? pad + x : x)));
        continue;
      }
    }
    // where the words over it are set
    const set = at - from < 4 ? ATTRS.exec(l) : null;
    const side = set && attr(set[1], "align");
    if (side === "left" || side === "center" || side === "right") {
      if (!last || !SET.has(last.b.t)) { block({ t: "raw", md: s }); continue; }
      if (side !== "left") last.b.at = side;
      last.src!.push(...(at && !gap.length ? [""] : gap), l);
      gap = [];
      para = null;
      continue;
    }
    // a line of = signs, or of dashes that aren't the three of a divider, makes a heading of the words over it
    if (para?.b.t === "p" && /^(?:=+|--|-{4,})\s*$/.test(s) && at - from < 4) {
      para.src!.push(l);
      Object.assign(para.b, { t: s.startsWith("=") ? "h1" : "h2", md: para.b.md!.trimEnd() });
      para = null;
      continue;
    }
    if (!far && RULE.test(s)) { block({ t: "hr" }); continue; }
    // an item of a list. One that says nothing only goes under another.
    if ((m = SIGN.exec(s)) && (m[3] || !para || LIST.has(para.b.t))) {
      const depth = inside((x) => x.at + 2);
      const beside = items[depth];
      const n = m[2] ? Number(m[2]) : 0;
      const its = depth ? items[depth - 1].in : 0;
      items.length = depth;
      items.push({ at, in: inItem(l), n: n || beside?.n });
      const body = m[4] ?? "";
      const box = m[2] ? null : /^\[([ xX])\](?:\s+(.*))?$/.exec(body);
      const folds = m[2] ? null : /^>\s?(.*)$/.exec(body);
      const b: Block = box ? { t: "todo", done: box[1] !== " ", depth, md: box[2] ?? "" } : folds ? { t: "ul", toggle: true, depth, md: folds[1] } : m[2] ? { t: "ol", depth, md: body, ...(n !== 1 && !beside?.n ? { start: n } : {}) } : { t: "ul", depth, md: body };
      para = put(b, [l], at, its);
      para.again = !!n && n === beside?.n;
      continue;
    }
    if (far) {
      let j = i + 1;
      while (j < lines.length && (!lines[j].trim() || columns(lines[j]) >= from + 4)) j++;
      while (!lines[j - 1].trim()) j--;
      block({ t: "code", lang: "", md: lines.slice(i, j).map((x) => moved(x, -from - 4)).join("\n") }, j);
      continue;
    }
    // a picture alone on its line, a table (with what its next line says of it); raw HTML is kept as written
    const img = imgOf(l);
    if (img) { block(img); continue; }
    const bars = s.startsWith("|");
    if (bars || (s.includes("|") && lines[i + 1]?.includes("|") && DASHES.test(lines[i + 1].trim()) && cellsOf(l).length === cellsOf(lines[i + 1]).length)) {
      let j = i + 1;
      while (j < lines.length && (bars ? /^\s*\|/.test(lines[j]) : lines[j].includes("|")) && columns(lines[j]) - from < 4) j++;
      const says = j < lines.length ? ATTRS.exec(lines[j]) : null;
      const t = tableOf(lines.slice(i, j), says?.[1] || "");
      const end = t && says ? j + 1 : j;
      // Its cells' code and their lists in HTML, and a line of dashes that isn't as long as its first, are this page's own.
      const its = lines.slice(i, j).join("\n");
      const ours = t && (cellsOf(l).length !== cellsOf(lines[i + 1]).length || /<(?:ul|ol|li|p|pre)\b/i.test(its) || CELL_CODE.test(its));
      block(t || { t: "raw", md: lines.slice(i, j).map((x) => moved(x, -at)).join("\n") }, end, ours ? tableMd(t).split("\n").map((x) => " ".repeat(at) + x) : undefined);
      continue;
    }
    if (HTML.test(s) || (!para && /^(?:!\[[^\]]*\]\([^)]*\)|<(?!\/?(?:u|mark|sup|sub|span)\b)\/?[a-z][^>]*>)\s*$/i.test(s))) {
      let j = i + 1;
      // A comment ends where it says so, and other HTML at a blank line.
      const ends = s.startsWith("<!--") ? lines.findIndex((x, k) => k >= i && x.includes("-->")) + 1 : 0;
      if (ends) j = ends;
      else while (j < lines.length && lines[j].trim()) j++;
      block({ t: "raw", md: lines.slice(i, j).map((x) => moved(x, -at)).join("\n") }, j);
      continue;
    }
    if ((m = /^\[\^([\w-]{1,20})\]:\s?(.*)$/.exec(s))) {
      items.length = deep;
      para = put({ t: "fn", label: m[1], md: m[2], ...more }, [l], at, from);
      items.push({ at: at + 2, in: at + 4 });
      continue;
    }
    if (at - from < 4 && (m = /^(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/.exec(s))) { block({ t: `h${m[1].length}`, md: m[2] ?? "" }); continue; }
    if (s.startsWith(">")) {
      let j = i + 1;
      // "> 💡 text" is a callout; a quote's next lines are the same quote
      while (j < lines.length && QUOTE.test(lines[j]) && !EMOJI.test(lines[j].replace(QUOTE, ""))) j++;
      const signs = lines.slice(i, j).map((x) => QUOTE.exec(x)![0]);
      const body = quoted(signs.map((sign, k) => lines[i + k].slice(sign.length)));
      const [first, ...rest] = body.map((x) => x.replace(HARD, ""));
      const em = first.match(EMOJI)?.[0];
      const b: Block = em && first.slice(em.length).startsWith(" ") ? { t: "callout", emoji: em, md: [first.slice(em.length).trim(), ...rest].join("\n") } : { t: "quote", md: [first, ...rest].join("\n") };
      block(b, j, body.map((x, k) => (columns(signs[k]) - from < 4 ? signs[k] : signs[0]) + x));
      continue;
    }
    // a file of the doc's, or a note inside this one: a link to it, alone on its line
    if ((m = /^\[([^\]]*)\]\((files\/[\w.-]+)\)$/.exec(s.trim()))) { block({ t: "file", label: m[1], href: m[2] }); continue; }
    if ((m = /^\[([^\]]*)\]\(#\/notes\/([\w-]+)\)$/.exec(s.trim()))) { block({ t: "sub", label: m[1], href: m[2] }); continue; }
    // where links go, by their names: nobody sees those lines
    if (!para && /^\[[^\]^][^\]]*\]:\s*\S/.test(s)) { block({ t: "raw", md: s }); continue; }
    // a line goes on with the words before it, a list item's included, unless it starts something
    if (para && (para.b.md || !LIST.has(para.b.t))) {
      const { b } = para;
      para.src!.push(l);
      b.md = (HARD.test(b.md!) ? `${b.md!.replace(HARD, "")}\n` : `${b.md!.trimEnd()} `) + s;
      continue;
    }
    items.length = deep;
    para = put({ t: "p", md: s, ...more }, [l], at, from);
  }
  for (const { b } of parts) if (SAYS.has(b.t)) b.md = b.md!.replace(HARD, "").trimEnd();
  return { parts, tail: gap };
}
export const partsOf = (md: unknown): Part[] => read(md).parts;
export const parseBlocks = (md: unknown): Block[] => read(md).parts.map((p) => p.b);

// A block between fences longer than any in it.
const fenced = (lang: string, md: string): string => {
  const f = "`".repeat(Math.max(3, ...[...md.matchAll(/^\s*(`{3,})/gm)].map((m) => m[1].length + 1)));
  return `${f}${lang}\n${md}\n${f}`;
};
const HEADS = ["h1", "h2", "h3", "h4", "h5", "h6"];
// What's set in the middle or on the right, by a line under it.
const SET = new Set(["p", ...HEADS, "quote", "callout"]);
// The kinds that are a line of words.
const SAYS = new Set(["p", "ul", "ol", "todo", "fn"]);
// A block's lines in the note's markdown, `n` its number in its list. A new line in its words is written as a hard break, two
// spaces and a new line, so it comes back.
function linesOf(b: Block, n: number): string[] {
  const md = String(b.md ?? "");
  const says = (sign: string, wide = sign.length): string => sign + md.replace(/\n/g, `  \n${" ".repeat(wide)}`);
  const own = ((): string => {
    switch (b.t) {
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6": return says(`${"#".repeat(Number(b.t[1]))} `, 0);
      case "ul": return says(b.toggle ? "- > " : "- ", 2);
      case "ol": return says(`${n}. `);
      case "todo": return says(`- [${b.done ? "x" : " "}] `, 2);
      case "quote": return quoted(md.split("\n")).map((l) => `> ${l}`).join("\n");
      case "callout": return quoted(md.split("\n").filter((l, i) => !i || l.trim()).map((l, i) => (i && EMOJI.test(l) ? `\u2060${l}` : l))).map((l, i) => (i ? `> ${l}` : `> ${b.emoji || "💡"} ${l}`)).join("\n");
      case "code": return fenced(b.lang || "", md);
      case "hr": return "---";
      case "sub": return `[${b.label || "Untitled"}](#/notes/${b.href})`;
      case "table": return tableMd(b);
      case "img": return imgMd(b);
      case "fn": return `[^${b.label || "1"}]: ${md.replace(/\n/g, " ")}`;
      case "toc": return "```toc\n```";
      case "choices": return `\`\`\`choices\n${md}\n\`\`\``;
      case "file": return `[${String(b.label || "").replace(/[[\]\n]/g, " ").trim() || b.href!.slice("files/".length)}](${b.href})`;
      case "ask": return fenced("ask", md);
      case "raw": return md;
      default: return says("", 0);
    }
  })();
  return [...own.split("\n"), ...(b.at && SET.has(b.t) ? [`{: align=${b.at}}`] : [])];
}
// Whether one may be right under another with no blank line between: words would go on with the words above them, dashes make
// a heading of them, and an item that says nothing, or starts at a number that isn't 1, be more of them.
const ENDED = new Set([...HEADS, "hr", "code", "toc", "choices", "ask", "table"]);
const PARAGRAPH = new Set(["p", "fn", "sub", "file", "img", "raw"]);
function close(a: Block, b: Block, first: string): boolean {
  if (a.t === "raw") return b.t === "raw" || /-->\s*$/.test(a.md!);
  const [item, within] = [LIST.has(a.t), (b.depth || 0) > (a.depth || 0)];
  // An item that says nothing has no words, and a blank line would end it.
  if (ENDED.has(a.t) || (item && !a.md) || (a.at && !a.depth)) return a.t !== "table" || !(PARAGRAPH.has(b.t) || b.t === "table");
  const quote = a.t === "quote" || a.t === "callout" || (!!a.toggle && within);
  if (PARAGRAPH.has(b.t)) return false;
  if (b.t === "hr") return !first.trim().startsWith("-") || quote || (item && !within);
  if (b.t === "table") return !quote && a.t !== "fn" && (item ? within : (a.depth || 0) === (b.depth || 0));
  if (b.t === "quote" || b.t === "callout") return !quote;
  if (b.t === "code") return FENCE.test(first.trim());
  if (LIST.has(b.t)) return (item && !within) || /^\s*(?:[-*+]|1[.)])\s+\S/.test(first);
  return true;
}
const likeOne = (a: Part | undefined, b: Part | undefined): boolean => a === b || (!!a && !!b && linesOf(a.b, 1).join("\n") === linesOf(b.b, 1).join("\n"));
// Blocks as one text, and where each is in it. One that has its lines keeps them as they're written, moved to where it's in
// the item it's in now: this page's own lists go in by two a step, and markdown's by the width of the sign they're under.
// `count`: an item's number is the one after the last one's, as when they come from two texts.
export function joinParts(parts: Part[], count = false): { text: string; at: [number, number][] } {
  const items: In[] = [];
  const at: [number, number][] = [];
  let text = "";
  parts.forEach((p, i) => {
    const { b, src, gap } = p;
    const before = parts[i - 1];
    if (before && gap?.length && LIST.has(before.b.t) && !before.b.md) items.pop();
    const deep = Math.min(b.depth || 0, items.length);
    const from = deep ? items[deep - 1].in : 0;
    const beside = items[deep];
    const list = LIST.has(b.t);
    const said = b.t !== "ol" ? undefined : src && !count ? Number(/\d+/.exec(src[0])![0]) : b.start ?? 1;
    const n = said === undefined ? beside?.n : !beside?.n || (src && !count) ? said : p.again ? beside.n : beside.n + 1;
    let col = from;
    let lines: string[];
    if (src) {
      const rel = p.at! - p.from!;
      const code = b.t === "code" && !FENCE.test(src[0].trim());
      if (rel >= 0 && (rel < 4 || code)) col += rel;
      // Not in an item that's further left than it was.
      if (beside && col >= (list ? beside.at + 2 : beside.in)) col = list ? beside.at : from;
      lines = src.map((l) => moved(l, col - p.at!));
      if (said !== undefined) lines[0] = lines[0].replace(/\d+/, (x) => (Number(x) === n ? x : String(n)));
    } else lines = linesOf(b, n ?? 1).map((l) => (l ? " ".repeat(from) + l : l));
    if (before) {
      const near = close(before.b, b, lines[0]);
      const listed = list && (LIST.has(before.b.t) || !!before.b.depth);
      text += gap?.length ? `\n${gap.map((l) => `${l}\n`).join("")}` : near && (gap ? listed || likeOne(p.prev, before) : listed) ? "\n" : "\n\n";
    }
    items.length = deep;
    if (list) items.push({ at: col, in: inItem(lines[0]), n });
    else if (b.t === "fn") items.push({ at: col + 2, in: col + 4 });
    const start = text.length;
    text += lines.join("\n");
    at.push([start, text.length]);
  });
  return { text, at };
}
export const joinBlocks = (blocks: Block[]): string => `${joinParts(blocks.map((b) => ({ b }))).text.replace(/\s+$/, "")}\n`;
// A doc's markdown as every reader of markdown takes it, the package's editor and a relic's among them: what's written in a way
// that only this app reads as it's meant is written in theirs, and all the rest stays as it is.
export function standardMd(md: unknown): string {
  const { parts, tail } = read(md);
  return [...(parts[0]?.gap ?? []), ...(parts.length ? [joinParts(parts).text] : []), ...tail].join("\n");
}

/* ---------- a line's words as HTML ---------- */

const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// "@page", "@page/widget", "@note:<id>", "@ws:<id>", or an agent, a thread or a person by name: the page says which are
// chips (chip(token) gives its HTML, or nothing for a token that names nothing).
const TOKEN = /(^|[\s(])@((?:ws|note|group|task):[a-z0-9][a-z0-9-]*|[a-z0-9][\w-]*(?:\/[\w.-]*\w)?)(?![\w/-])/gi;
const SAFE_URL = /^(https?:|mailto:|#\/|files\/[\w.-]+$)/i;
// TeX in a line: $x^2$. As GitHub reads it, so a price isn't one: no space inside the signs, no letter or digit against
// them outside.
const TEX = /(^|[^\\$\w])\$(?![\s$])([^$\n]{1,600}?)(?<![\s\\])\$(?![\w$])/g;

// A date or a choice in the words, and a footnote's number: each a chip, kept as it's written (data-x).
const DATE_CHIP = /\[\[(\d{4}-\d{2}-\d{2})\]\]/g;
const CHOICE_CHIP = /\[\[([^[\]|:\n]{1,40}):\s*([^[\]\n]{1,80})\]\]/g;
const NOTE_REF = /\[\^([\w-]{1,20})\](?!:)/g;
export const dateWords = (d: string): string => {
  const t = new Date(`${d}T12:00:00Z`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
const xchip = (x: string, cls: string, words: string, more = "") => `<span class="dchip ${cls}" contenteditable="false" data-x="${esc(x)}"${more}>${esc(words)}</span>`;

export function inlineHtml(md: unknown, { chip = () => null, tone = () => "", file = (href) => href }: { file?: (href: string) => string; chip?: (token: string) => string | null; tone?: (name: string, value: string) => string } = {}): string {
  const keep: string[] = [];
  const hold = (html: string): string => `\u0005${keep.push(html) - 1}\u0006`;
  let s = String(md ?? "");
  // code spans first: nothing in them is markdown
  s = s.replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  s = s.replace(TEX, (_, pre, tex) => `${pre}${hold(`<span class="tex" contenteditable="false" data-x="${esc(`$${tex}$`)}" data-tex="${esc(tex)}">${esc(tex)}</span>`)}`);
  s = s.replace(/\\([!-/:-@[-`{-~])/g, (_, c) => hold(esc(c)));
  s = s.replace(DATE_CHIP, (all, d) => hold(xchip(all, "dchip--date", dateWords(d))));
  s = s.replace(CHOICE_CHIP, (all, name, v) => ((c) => hold(xchip(all, "dchip--choice", v.trim(), `${c ? ` data-c="${c}"` : ""} title="${esc(name.trim())}"`)))(colour(tone(name.trim(), v.trim()))));
  s = s.replace(NOTE_REF, (all, n) => hold(`<sup class="fnr" contenteditable="false" data-x="${esc(all)}">${esc(n)}</sup>`));
  s = s.replace(/\[([^[\]\n]+)\]\(([^)\s]+)\)/g, (all, text, href) => (SAFE_URL.test(href) ? hold(/^files\//.test(href) ? `<a href="${esc(file(href))}" data-h="${esc(href)}">` : `<a href="${esc(href)}">`) + text + hold("</a>") : all));
  s = s.replace(TOKEN, (all, pre, tok) => { const c = chip(tok); return c ? pre + hold(c) : all; });
  s = esc(s);
  // how words look, where markdown has no mark for it: these tags and no others, with no attribute but a colour of ours
  s = s.replace(/&lt;(u|sup|sub)&gt;([\s\S]*?)&lt;\/\1&gt;/g, "<$1>$2</$1>")
    .replace(/&lt;(mark|span)(?: data-c=&quot;(\w+)&quot;)?&gt;([\s\S]*?)&lt;\/\1&gt;/g, (all, tag, c, inner) => (tag === "mark" || colour(c) ? `<${tag}${colour(c) ? ` data-c="${colour(c)}"` : ""}>${inner}</${tag}>` : all));
  s = s.replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>").replace(/__([^_\n]+?)__/g, "<b>$1</b>")
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?!\w)/g, "$1<i>$2</i>").replace(/(^|[^\w])_([^_\n]+?)_(?!\w)/g, "$1<i>$2</i>")
    .replace(/~~([^~\n]+?)~~/g, "<s>$1</s>").replace(/\n/g, "<br>");
  return s.replace(/\u0005(\d+)\u0006/g, (_, i) => keep[i]);
}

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

// The note's markdown with its open suggestions laid over it, as an agent reads them: CriticMarkup, {~~old~>new~~}. Each is
// where its words are; one whose words aren't there any more, or overlap one before it, isn't shown (`missing`).
export function critic(md: unknown, suggestions: Suggestion[]): { md: string; missing: string[] } {
  const spots: (Suggestion & { at: number })[] = [];
  const missing: string[] = [];
  for (const s of suggestions) {
    const at = findIn(md, s.find, s.nth);
    if (at < 0 || spots.some((o) => at < o.at + o.find.length && o.at < at + s.find.length)) { missing.push(s.id); continue; }
    spots.push({ ...s, at });
  }
  spots.sort((a, b) => b.at - a.at);
  let out = String(md);
  for (const { at, find, replace } of spots) out = out.slice(0, at) + (find && replace ? `{~~${find}~>${replace}~~}` : find ? `{--${find}--}` : `{++${replace}++}`) + out.slice(at + find.length);
  return { md: out, missing };
}

// Accepting one: its words, replaced. Null when they aren't there any more.
export function accept(md: string, s: Pick<Suggestion, "find" | "replace" | "nth">): string | null {
  const at = findIn(md, s.find, s.nth);
  return at < 0 ? null : md.slice(0, at) + s.replace + md.slice(at + s.find.length);
}

/* ---------- plain words ---------- */

// Where some words in a quote are set, on a line under them.
const SIDE = /\n[ \t]*\{:[^\n]*\}[ \t]*(?=\n|$)/g;
// A note's words without its markdown, for search and for a line about it.
const plainInline = (md: string): string => String(md || "").replace(SIDE, "").replace(DATE_CHIP, (_, d) => dateWords(d)).replace(CHOICE_CHIP, "$2").replace(NOTE_REF, "").replace(TEX, "$1$2").replace(/<\/?(?:u|sup|sub|mark|span)(?: data-c="\w+")?>/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\\([!-/:-@[-`{-~])|[*_~`]+/g, (_, c) => c ?? "");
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
