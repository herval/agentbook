// A Claude Doc, as a doc of agentbook's (ab_artifact). Its content isn't in its artifact's files: the Docs connector
// hands it over, and only to a session that has it, in that session's tool results. So it's read from there: the
// session's conversation record (agentbook-cli's /artifact-doc route), where each result is as it came, or saved
// beside the record when it was too big for the conversation. What a session reads for it:
//   the doc (its tabs), each tab's body as a view (a tree of blocks, in XML), each widget a tab embeds (a chart's or a
//   diagram's code), its comments, and the files it cites (a chart's CSV, a picture), with its artifact tools.
//
// docRead gathers those, and docOf makes the doc: each tab's markdown (shared/notes-md.ts), its files (a figure that
// draws itself per widget: shared/doc-figure.ts; pictures; a chart's rows), and its comments, on the words they were on.
// What's still to read is said (`need`), for the session to read before asking again.

import { COLORS, joinBlocks, plainText } from "../shared/notes-md.ts";
import type { Block } from "../shared/notes-md.ts";
import { figureHtml } from "../shared/doc-figure.ts";
import { unentity } from "../shared/jsx.ts";
import { noteFileName } from "../shared/notes.ts";
import { bookRead, bookTakes } from "./claude-sheet.ts";
import type { BookRead } from "./claude-sheet.ts";
import { answeredIn, lastPart, untagged } from "./session-record.ts";

/* ---------- what the session read ---------- */

type Obj = Record<string, any>;
export interface DocRead {
  // The doc: { name, tabs: { [file]: { name, order, parent? } } } and files: [{ id, name, content: { id } }].
  doc: Obj | null;
  // Each tab's tree, and each widget, by node id; `outline`: only its outline was read.
  trees: Record<string, { xml: string; outline: boolean }>;
  widgets: Record<string, Obj>;
  // A Claude Sheet's workbook, by its node id (claude-sheet.ts).
  books: Record<string, BookRead>;
  // What it says of a file it cites, by blob id ({ asset, mime, name… }).
  blobs: Record<string, Obj>;
  comments: Obj[];
  commented: boolean;
  // The files read from its artifact, by their id or their name there: where each was saved.
  saved: Record<string, string>;
  // Ones that came as text in the answer itself (a CSV).
  inline: Record<string, string>;
}

// The JSON answer a tool result's text holds: it may come after a line the app adds, and before advice the connector does.
function answersIn(text: string): Obj[] {
  for (let at = text.indexOf("{"), tries = 0; at >= 0 && tries < 20; at = text.indexOf("{", at + 1), tries++) {
    let depth = 0;
    let said = false;
    for (let i = at; i < text.length; i++) {
      const c = text[i];
      if (said) {
        if (c === "\\") i++;
        else if (c === '"') said = false;
      } else if (c === '"') said = true;
      else if (c === "{") depth++;
      else if (c === "}" && !--depth) {
        try {
          const j = JSON.parse(text.slice(at, i + 1));
          if (j && typeof j === "object") return [j];
        } catch {}
        break;
      }
    }
  }
  return [];
}
// `record`: the conversation's, as text (JSONL). `open`: a file the record says a result was saved in, as text, or null
// when it isn't one of this conversation's.
export function docRead(record: string, url: string, open: (p: string) => string | null): DocRead {
  const r: DocRead = { doc: null, trees: {}, widgets: {}, books: {}, blobs: {}, comments: [], commented: false, saved: {}, inline: {} };
  const id = lastPart(url);
  const ids = new Set([id, id.split("-").pop() || id]);
  const ours = (frame: Obj | undefined, container: Obj | undefined) => [frame?.url, frame?.artifactUrl].map(lastPart).concat([frame?.slug, container?.id]).some((x) => x && (ids.has(x) || id.endsWith(`-${x}`)));
  for (const { name, input, parts, texts } of answeredIn(record, open)) {
    // One read by its id (read_asset): its text, or where its bytes were saved.
    if (/read_asset$/.test(name) && input.id) {
      const at = parts.map((t) => /(?:^|[\s"'(])(\/[^\s"'()]+)/.exec(t)?.[1]).find(Boolean);
      const said = untagged(texts) ?? parts.find((t) => t.includes("\n") && /[,\t;<]/.test(t.split("\n")[0]) && !t.trimStart().startsWith("{"));
      if (said) r.inline[input.id] = said;
      else if (at) r.saved[input.id] = at;
      continue;
    }
    // A file of its artifact's, saved on this machine: a picture's or a CSV's bytes never ride the Docs connector.
    for (const t of parts) for (const m of t.matchAll(/(?:^|[\s"'(])(\/[^\s"'()]*?([0-9a-f]{32}|[\w-]+\.(?:csv|tsv|json|png|jpe?g|gif|webp|svg))(?:\.\w{2,5})?)(?=$|[\s"'),])/gim)) if (/artifact/i.test(name)) r.saved[m[2]] = m[1];
    if (!/Docs?__(read|query)$/i.test(name) && !input?.ref?.object && input?.object !== "utterance") continue;
    for (const a of texts.flatMap(answersIn)) {
      if (a.verdict && a.verdict !== "allow") continue;
      if (input.ref?.object === "project" && ours(a.frame, { id: input.ref.id })) {
        if (a.frame?.slug) ids.add(a.frame.slug);
        r.doc = { ...(a.value || {}), files: a.files || a.value?.files || [], slug: a.frame?.slug || "" };
        // A Sheet's own read lists its sheets too.
        const book = bookIn(r.doc);
        if (book && a.workbook?.readSheets) bookTakes((r.books[book] ||= bookRead()), { kind: "readSheets" }, a.workbook.readSheets);
      } else if (!ours(a.frame, input.container)) continue;
      else if (input.object === "utterance") {
        r.comments = Array.isArray(a.rows) ? a.rows : [];
        r.commented = true;
      } else if (input.ref?.object === "node") {
        const node = String(input.ref.id);
        if (input.engine === "workbook" || /"?kind"?:\s*"read(Sheets|Cells|CellFormats)"/.test(JSON.stringify(input.payload || "").replace(/\\/g, ""))) {
          bookTakes((r.books[node] ||= bookRead()), input.payload, a.value || a.data);
          continue;
        }
        const xml = a.data?.xml ?? a.value?.xml;
        if (typeof xml === "string") {
          const outline = /^<doc\b[^>]*\boutline='true'/.test(xml) || /<gap\b/.test(xml);
          // A part of it read later doesn't take the place of the whole.
          if (!input.payload?.parentId && !input.payload?.sinceRev && (!outline || !r.trees[node] || r.trees[node].outline)) r.trees[node] = { xml, outline };
        } else if (typeof a.value?.code === "string") r.widgets[node] = a.value;
      } else if (input.ref?.object === "blob") r.blobs[String(input.ref.id).replace(/^blob\//, "")] = a.value || a.data || {};
    }
  }
  return r;
}

// The node of its workbook, when it's a Sheet and not a doc.
export const bookIn = (doc: Obj | null): string | null => {
  const f = ((doc?.files || []) as Obj[]).find((x) => x.content?.engine === "workbook");
  return f?.content?.id ? String(f.content.id) : null;
};

/* ---------- its tree, as blocks ---------- */

interface El {
  tag: string;
  at: Record<string, string>;
  kids: (El | string)[];
}
export function xmlOf(xml: string): El {
  const root: El = { tag: "", at: {}, kids: [] };
  const stack = [root];
  for (const m of xml.matchAll(/<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:'[^']*'|"[^"]*"))*)\s*(\/?)>|([^<]+)|<!\[CDATA\[([\s\S]*?)\]\]>/g)) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      const i = stack.map((e) => e.tag).lastIndexOf(m[1]);
      if (i > 0) stack.length = i;
    } else if (m[2]) {
      const e: El = { tag: m[2], at: Object.fromEntries([...m[3].matchAll(/([\w:-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")/g)].map((a) => [a[1], unentity(a[2] ?? a[3] ?? "")])), kids: [] };
      top.kids.push(e);
      if (!m[4]) stack.push(e);
    } else if (m[5]) top.kids.push(unentity(m[5]));
    // Code comes in CDATA: its words as they are, entities and all.
    else if (m[6]) top.kids.push(m[6]);
  }
  return root;
}
const els = (e: El) => e.kids.filter((k): k is El => typeof k !== "string");
const tone = (c: string | undefined) => ((x) => (x === "grey" ? "gray" : COLORS.includes(x) ? x : ""))(String(c || "").toLowerCase());
// Marks hug their words in markdown: the spaces go outside them.
const hug = (s: string, a: string, z = a) => {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s) || ["", "", s, ""];
  return m[2] ? `${m[1]}${a}${m[2]}${z}${m[3]}` : s;
};
export interface DocParts {
  blocks: Block[];
  // What it cites: each widget and file, with the block that shows it.
  embeds: { ref: string; block: Block }[];
  choices: Record<string, Map<string, string>>;
  notes: Set<string>;
}
export function blocksOf(xml: string): DocParts {
  const p: DocParts = { blocks: [], embeds: [], choices: {}, notes: new Set() };
  const tree = xmlOf(xml);
  const doc = els(tree).find((e) => e.tag === "doc") || tree;

  // A block's words are many short runs, each with its own marks (a bold sentence typed over time is a dozen bold
  // runs): the same mark on runs that follow each other is one mark here.
  type Mark = [open: string, close: string];
  type Run = { text: string; marks: Mark[] };
  function runs(e: El, marks: Mark[], pics: El[], out: Run[]): Run[] {
    const add = (text: string) => void (text && out.push({ text, marks }));
    const within = (k: El, open: string, close = open) => void runs(k, marks.some((m) => m[0] === open) ? marks : [...marks, [open, close]], pics, out);
    for (const k of e.kids) {
      if (typeof k === "string") {
        add(k);
        continue;
      }
      const c = tone(k.at.color);
      switch (k.tag) {
        case "bold": case "strong": within(k, "**"); break;
        case "italic": case "em": within(k, "_"); break;
        case "strike": case "strikethrough": within(k, "~~"); break;
        case "underline": within(k, "<u>", "</u>"); break;
        case "code": within(k, "`"); break;
        case "link": /^(https?:|mailto:)/i.test(k.at.href || "") ? within(k, "[", `](${k.at.href.replace(/[\s()]/g, (x) => `%${x.charCodeAt(0).toString(16)}`)})`) : runs(k, marks, pics, out); break;
        case "baseline": k.at.shift === "sub" ? within(k, "<sub>", "</sub>") : within(k, "<sup>", "</sup>"); break;
        case "superscript": within(k, "<sup>", "</sup>"); break;
        case "subscript": within(k, "<sub>", "</sub>"); break;
        case "highlight": within(k, c && c !== "yellow" ? `<mark data-c="${c}">` : "<mark>", "</mark>"); break;
        case "textColor": case "color": c ? within(k, `<span data-c="${c}">`, "</span>") : runs(k, marks, pics, out); break;
        case "date": add(/^\d{4}-\d{2}-\d{2}/.test(k.at.value || "") ? `[[${k.at.value.slice(0, 10)}]]` : k.at.value || inline(k, pics)); break;
        case "mention": add(`@${k.at.name || k.at.label || "someone"}`); break;
        case "dropdown": case "enum": case "select": add(choice(k)); break;
        case "footnote": add(`[^${k.at.footnote || k.at.number || k.at.n || "1"}]`); break;
        case "hardBreak": case "break": case "br": add("\n"); break;
        case "media": case "image": pics.push(k); break;
        case "math": case "equation": {
          const tex = (k.at.tex || k.at.value || inline(k, [])).replace(/\s+/g, " ").trim();
          if (tex) out.push({ text: `$${tex}$`, marks: [] });
          break;
        }
        case "comment": case "pending": break;
        // A run of words, or a mark there's nothing for here: its words.
        default: k.at.value && !k.kids.length ? add(k.at.value) : runs(k, marks, pics, out);
      }
    }
    return out;
  }
  const same = (a: Mark, b: Mark) => a[0] === b[0] && a[1] === b[1];
  function say(list: Run[]): string {
    let out = "";
    for (let i = 0; i < list.length; ) {
      const r = list[i];
      if (!r.marks.length) {
        out += r.text;
        i++;
        continue;
      }
      // The mark that goes on the longest from here is the outer one.
      const reach = (m: Mark) => { let j = i; while (j < list.length && list[j].marks.some((x) => same(x, m))) j++; return j; };
      const m = r.marks.reduce((best, x) => (reach(x) > reach(best) ? x : best));
      const to = reach(m);
      const inner = say(list.slice(i, to).map((x) => ({ text: x.text, marks: x.marks.filter((y) => !same(y, m)) })));
      // A mark doesn't reach across a line in markdown: each line has its own.
      out += inner.split("\n").map((l) => hug(m[0] === "[" ? l.replace(/[[\]](?!\[|\^)/g, "") : l, m[0], m[1])).join("\n");
      i = to;
    }
    return out;
  }
  const inline = (e: El, pics: El[]): string => say(runs(e, [], pics, []));
  function choice(k: El): string {
    const value = (k.at.value || k.at.label || k.at.name || k.at.text || k.at.option || inline(k, [])).replace(/[[\]|\n]/g, " ").trim();
    const name = (k.at.enumName || k.at.title || k.at.list || "Status").replace(/[[\]|:\n]/g, " ").trim();
    if (!value) return "";
    (p.choices[name] ||= new Map()).set(value, tone(k.at.color));
    for (const o of String(k.at.options || "").split("|").map((x) => x.trim()).filter(Boolean)) if (!p.choices[name].has(o)) p.choices[name].set(o, "");
    return `[[${name}: ${value}]]`;
  }
  const picture = (e: El, at: El = e): Block => {
    const dims = /(\d+)\D+(\d+)/.exec(e.at.dims || "");
    const w = Number(at.at.width || e.at.width || dims?.[1]) || 0;
    const side = at.at.align || e.at.align;
    const b: Block = { t: "img", src: e.at.ref || e.at.src || "", alt: (e.at.alt || e.at.caption || at.at.caption || "").replace(/\s+/g, " ").trim(), ...(w ? { width: w } : {}), ...(side === "center" || side === "right" ? { at: side } : {}) };
    p.embeds.push({ ref: b.src || "", block: b });
    return b;
  };
  // A block's words, and the pictures that stood in them (each its own block, after it).
  const words = (e: El, made: Omit<Block, "md">, out: Block[]) => {
    const pics: El[] = [];
    const md = inline(e, pics).replace(/^\s+|\s+$/g, "");
    if (md || !pics.length) out.push({ ...made, md });
    for (const x of pics) out.push(picture(x));
  };
  const textOf = (e: El): string => (e.tag === "paragraph" ? inline(e, []) : e.tag === "list" ? els(e).map((li) => `• ${els(li).map(textOf).join(" ")}`).join("\n") : els(e).length ? els(e).map(textOf).join("\n") : inline(e, []));

  function list(e: El, depth: number, out: Block[]) {
    const kind = e.at.kind || "bullet";
    for (const li of els(e)) {
      const t = kind === "ordered" ? "ol" : kind === "check" || kind === "task" || li.at.checked != null ? "todo" : "ul";
      const made: Omit<Block, "md"> = { t, depth: Math.min(3, depth), ...(t === "todo" ? { done: li.at.checked === "true" } : {}), ...(li.at.toggle === "true" ? { t: "ul", toggle: true } : {}) };
      const kids = els(li);
      const first = kids.findIndex((k) => k.tag === "paragraph");
      if (first < 0 && !kids.some((k) => k.tag === "list")) words(li, made, out);
      else if (first >= 0) words(kids[first], made, out);
      const own = out[out.length - 1];
      kids.forEach((k, i) => {
        if (i === first) return;
        if (k.tag === "list") list(k, depth + 1, out);
        // More words of the same item: a line under it; under a toggle, a bullet it folds.
        else if (k.tag === "paragraph" && made.toggle) words(k, { t: "ul", depth: Math.min(3, depth + 1) }, out);
        else if (k.tag === "paragraph" && own && out[out.length - 1] === own) own.md = `${own.md}\n${inline(k, [])}`;
        else block(k, out);
      });
    }
  }
  function table(e: El, out: Block[]) {
    const rows: string[][] = [];
    const b: Block = { t: "table", rows };
    const fills: Record<string, string> = {};
    const spans: Record<string, [number, number]> = {};
    const widths: number[] = [];
    const align: string[] = [];
    const taken = new Set<string>();
    els(e).filter((r) => r.tag === "row").forEach((r, y) => {
      rows[y] ||= [];
      let x = 0;
      for (const c of els(r).filter((k) => k.tag === "cell")) {
        while (taken.has(`${y},${x}`)) rows[y][x++] = "";
        const [w, h] = [Math.max(1, Number(c.at.colspan) || 1), Math.max(1, Number(c.at.rowspan) || 1)];
        for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) taken.add(`${y + i},${x + j}`);
        rows[y][x] = els(c).length ? els(c).map(textOf).join("\n").trim() : inline(c, []);
        for (let j = 1; j < w; j++) rows[y][x + j] = "";
        if (w > 1 || h > 1) spans[`${y},${x}`] = [w, h];
        const fill = tone(c.at.color || c.at.fill || c.at.background);
        if (fill) fills[`${y},${x}`] = fill;
        (c.at.colwidth || "").split(",").map((v) => parseInt(v.replace(/\D/g, ""), 10)).forEach((v, j) => v > 0 && j < w && (widths[x + j] = v));
        const a = c.at.align || els(c).find((k) => k.at.align)?.at.align;
        if (y && a && w === 1) align[x] = a;
        x += w;
      }
    });
    const n = Math.max(1, ...rows.map((r) => r.length));
    b.rows = rows.map((r) => Array.from({ length: n }, (_, i) => r[i] ?? ""));
    if (!b.rows.length) return;
    if (widths.some(Boolean)) b.widths = Array.from({ length: n }, (_, i) => widths[i] || 0);
    if (align.some((a) => a === "center" || a === "right")) b.align = Array.from({ length: n }, (_, i) => (align[i] === "center" || align[i] === "right" ? (align[i] as "center") : ""));
    if (Object.keys(fills).length) b.fills = fills;
    if (Object.keys(spans).length) b.spans = spans;
    out.push(b);
  }
  function block(e: El, out: Block[]) {
    switch (e.tag) {
      case "paragraph": {
        if (e.at.footnote) return words(e, { t: "fn", label: e.at.footnote }, out);
        const h = Number(e.at.heading) || 0;
        const at: Pick<Block, "at"> = e.at.align === "center" || e.at.align === "right" ? { at: e.at.align } : {};
        return words(e, { t: h ? `h${Math.min(3, h)}` : "p", ...at }, out);
      }
      case "heading": return words(e, { t: `h${Math.min(3, Number(e.at.level || e.at.heading) || 1)}` }, out);
      case "list": return list(e, 0, out);
      case "table": return table(e, out);
      case "quote": case "blockquote": return void out.push({ t: "quote", md: els(e).map(textOf).join("\n") });
      case "callout": return void out.push({ t: "callout", emoji: e.at.emoji || e.at.icon || "💡", md: els(e).length ? els(e).map(textOf).join("\n") : inline(e, []) });
      case "code": case "codeBlock": return void out.push(/^toc$/i.test(e.at.lang || e.at.language || "") ? { t: "toc" } : { t: "code", lang: (e.at.lang || e.at.language || "").replace(/[^\w+#.-]/g, ""), md: raw(e) });
      case "divider": case "horizontalRule": case "rule": case "hr": return void out.push({ t: "hr" });
      case "toc": case "tableOfContents": return void out.push({ t: "toc" });
      case "embed": case "media": case "image": case "figure": return void out.push(picture(e));
      case "math": case "equation": return void out.push({ t: "code", lang: "math", md: e.at.tex || e.at.value || raw(e) });
      case "pending": case "comment": return;
      case "gap": return void p.notes.add("a part the session's reading left out");
      default:
        // A kind there's nothing for here: what's in it, as its own blocks.
        if (els(e).some((k) => ["paragraph", "list", "table", "embed", "quote"].includes(k.tag))) return els(e).forEach((k) => block(k, out));
        return words(e, { t: "p" }, out);
    }
  }
  const raw = (e: El): string => e.kids.map((k) => (typeof k === "string" ? k : k.tag === "hardBreak" || k.tag === "br" ? "\n" : raw(k))).join(els(e).some((k) => k.tag === "line" || k.tag === "paragraph") ? "\n" : "");
  for (const e of els(doc)) block(e, p.blocks);
  return p;
}

/* ---------- the doc ---------- */

export interface ClaudeDoc {
  title: string;
  tabs: { title: string; text: string; files: Record<string, Buffer> }[];
  // `tab`: which of them it's on; `quote`: the words, "" for the whole tab.
  comments: { tab: number; quote: string; resolved: boolean; msgs: { name: string; at: string; text: string }[] }[];
  notes: string[];
}
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const rowsOfCsv = (text: string, tabs: boolean): Record<string, unknown>[] => {
  const rows: string[][] = [[""]];
  let q = false;
  const sep = tabs ? "\t" : ",";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const row = rows[rows.length - 1];
    if (q) {
      if (c === '"' && text[i + 1] === '"') row[row.length - 1] += text[i++];
      else if (c === '"') q = false;
      else row[row.length - 1] += c;
    } else if (c === '"') q = true;
    else if (c === sep) row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  const [head, ...rest] = rows.filter((r) => r.length > 1 || r[0]);
  return rest.map((r) => Object.fromEntries((head || []).map((h, i) => [h, r[i] !== "" && r[i] != null && !Number.isNaN(Number(r[i])) ? Number(r[i]) : r[i] ?? ""])));
};

// The doc, from what the session read; or what's left to read. `read`: a file it saved on this machine (or null).
export function docOf(r: DocRead, read: (id: string) => Buffer | null): ClaudeDoc | { need: string[] } {
  if (!r.doc) return { need: ["the doc itself: the Docs connector's read, ref { object: \"project\", id: \"<the link>\" }"] };
  const order = (f: Obj) => String(r.doc!.tabs?.[f.id]?.order ?? "");
  const files = (r.doc.files as Obj[]).filter((f) => !f.mime || f.mime === "application/vnd.claude.page").sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  const need: string[] = [];
  const C = `container { kind: "project", id: "${r.doc.slug || "<doc id>"}" }`;
  for (const f of files) {
    const t = r.trees[f.content?.id];
    if (!t || t.outline) need.push(`the tab "${f.name}", whole: read ref { object: "node", id: "${f.content?.id}" }, engine "prose", ${C}, payload { kind: "view" }`);
  }
  if (!files.length) return { need: ["the doc itself again: its read lists its tabs in `files`"] };
  const parts = files.map((f) => (r.trees[f.content?.id] ? blocksOf(r.trees[f.content.id].xml) : null));
  const nodes = new Set(parts.flatMap((p) => p?.embeds || []).map((e) => e.ref).filter((x) => x.startsWith("node/")).map((x) => x.slice(5)));
  for (const n of nodes) if (!r.widgets[n]) need.push(`the figure ${n}: read ref { object: "node", id: "${n}" }, ${C}`);
  if (!r.commented) need.push(`its comments: query { object: "utterance", ${C} }`);
  if (need.length) return { need };

  const notes: string[] = [];
  const gone: string[] = [];
  const blobOf = (ref: string): { buf: Buffer; name: string } | null => {
    const id = ref.replace(/^blob\//, "");
    const asset = String(r.blobs[id]?.asset || r.blobs[id]?.id || id);
    const buf = read(asset) || read(id);
    if (!buf) gone.push(id);
    return buf ? { buf, name: String(r.blobs[id]?.name || `${id}`) } : null;
  };
  const tabs = files.map((f, i) => {
    const p = parts[i]!;
    const own: Record<string, Buffer> = {};
    const put = (name: string, buf: Buffer) => {
      const n = noteFileName(name, (x) => !!own[x]);
      own[n] = buf;
      return `files/${n}`;
    };
    for (const { ref, block } of p.embeds) {
      if (ref.startsWith("node/")) {
        const code = String(r.widgets[ref.slice(5)]?.code || "");
        const cited = [...new Set([...code.matchAll(/blob\/[\w-]+/g)].map((m) => m[0]))];
        const data: Record<string, unknown[]> = {};
        for (const b of cited) {
          const got = blobOf(b);
          if (!got) continue;
          const text = got.buf.toString("utf8");
          data[b] = rowsOfCsv(text, /^[^\n,]*\t/.test(text));
          if (!block.data) block.data = put(/\.\w+$/.test(got.name) ? got.name : `${got.name}.csv`, got.buf);
        }
        const label = /aria-label=(["'])(.*?)\1/.exec(code)?.[2] || /\btitle:\s*(["'])(.*?)\1/.exec(code)?.[2] || "";
        const title = block.alt || unentity(label);
        try {
          block.src = put(`${(label || title || "figure").slice(0, 50)}.html`, Buffer.from(figureHtml(code, { title, data }), "utf8"));
        } catch (e) {
          notes.push(`The figure "${title}" couldn't be read (${(e as Error).message}): it's its caption here.`);
          Object.assign(block, { t: "p", md: `_${title || "A figure that couldn't be brought over"}_` });
        }
        continue;
      }
      if (ref.startsWith("blob/")) {
        const got = blobOf(ref);
        const ext = got ? (got.buf[0] === 0x89 ? ".png" : got.buf[0] === 0xff ? ".jpg" : got.buf.subarray(0, 3).toString() === "GIF" ? ".gif" : got.buf.subarray(8, 12).toString() === "WEBP" ? ".webp" : /<svg/i.test(got.buf.subarray(0, 600).toString()) ? ".svg" : "") : "";
        if (got && ext) block.src = put(`${(block.alt || got.name).replace(/\.\w{2,5}$/, "").slice(0, 50)}${ext}`, got.buf);
        else Object.assign(block, { t: "p", md: `_${block.alt || "A picture"} (a file that wasn't brought over)_` });
        continue;
      }
      if (!/^https?:\/\//i.test(ref)) Object.assign(block, { t: "p", md: `_${block.alt || "Something embedded that isn't here"}_` });
    }
    // The doc's title is its first heading in Claude's, and a field of its own here.
    let blocks = p.blocks.filter((b) => b.md || b.t !== "p");
    if (i === 0 && blocks[0]?.t === "h1") blocks = blocks.slice(1);
    const choices = Object.entries(p.choices).map(([name, vs]) => `${name}: ${[...vs].map(([v, c]) => (c ? `${v}:${c}` : v)).join(" | ")}`);
    if (choices.length) blocks = [...blocks, { t: "choices", md: choices.join("\n") }];
    for (const n of p.notes) notes.push(`Not brought over: ${n}${files.length > 1 ? ` (in "${f.name}")` : ""}.`);
    return { title: String(f.name || `Tab ${i + 1}`), text: joinBlocks(blocks), files: own };
  });
  if (gone.length) notes.push(`${many(new Set(gone).size, "file")} it cites ${new Set(gone).size === 1 ? "wasn't" : "weren't"} read, so what shows ${new Set(gone).size === 1 ? "it" : "them"} is missing: ${[...new Set(gone)].slice(0, 6).join(", ")}. Read ${new Set(gone).size === 1 ? "it" : "them"} (the blob, then its asset with your artifact tools) and call this again.`);
  const title = String(r.doc.name || "").trim() || plainText(parts[0]!.blocks[0]?.md || "") || "Claude doc";

  // Its comments: a root is on a tab's words; what's said under it is a reply, and a resolve closes it.
  const at = new Map<string, ClaudeDoc["comments"][number]>();
  const rootOf = new Map<string, string>();
  for (const row of [...r.comments].sort((a, b) => (a.seq || 0) - (b.seq || 0))) {
    const v: Obj = row.payload?.value || {};
    const parent: Obj = v.parent || {};
    const root = parent.object === "utterance" ? rootOf.get(parent.id) || parent.id : row.id;
    if (row.verb === "delete") {
      at.delete(row.id);
      continue;
    }
    if (row.verb && row.verb !== "create") continue;
    rootOf.set(row.id, root);
    const c = at.get(root);
    if (v.kind === "resolve" || v.kind === "reopen") {
      if (c) c.resolved = v.kind === "resolve";
      continue;
    }
    const text = String(v.body || "").replace(/[\u2060\u200b]/g, "").trim();
    if (!text) continue;
    const said = { name: String(row.actor?.name || (row.actor?.channel === "agent" ? "Claude" : "Someone")) + (row.actor?.via === "mcp" ? " (through Claude)" : ""), at: String(row.at || ""), text };
    if (c) c.msgs.push(said);
    else if (parent.object !== "utterance") at.set(root, { tab: Math.max(0, files.findIndex((f) => f.content?.id === parent.id)), quote: String(parent.label || "").replace(/\s+/g, " ").trim(), resolved: false, msgs: [said] });
  }
  return { title, tabs, comments: [...at.values()].slice(0, 200), notes };
}
