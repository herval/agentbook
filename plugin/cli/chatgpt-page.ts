// A page of ChatGPT's, as a doc of agentbook's. Such a page is a list of blocks, each markdown with a few things of its
// own (a callout, a figure, a picture, a file, a prompt, a person), and details beside it (how wide a table's columns
// are, what was set in a figure). Its files aren't in it: each is a reference, read apart (chatgpt.ts).
//
// refsOf says which references a page names, and docOfPage makes the doc from its blocks and what came of those. No part
// of it runs, and nothing here reads anything: it's text in and text out.

import { joinBlocks, parseBlocks, plainText } from "../shared/notes-md.ts";
import type { Block } from "../shared/notes-md.ts";
import { noteFileName } from "../shared/notes.ts";
import { GPT_LINK, gptPageOf } from "../shared/chatgpt.ts";

type Obj = Record<string, any>;
export interface GptBlock {
  id: string;
  kind: string;
  markdown: string;
  metadata?: Obj | null;
}
// A reference read: its bytes, or why not. `extracted`: only the words of it came (a PDF's), not the file.
export type Ref = { buf: Buffer; type: string; extracted?: boolean } | { why: string };

/* ---------- its links ---------- */

// [words](where "title"), and a picture's or a file's with ! before it.
const LINK = /(!?)\[((?:\\.|[^[\]\\]|\[[^[\]]*\])*)\]\(\s*(?:<([^<>\n]*)>|((?:\\.|[^\s()\\]|\([^\s()]*\))*))(?:\s+"((?:\\.|[^"\\])*)")?\s*\)/g;
const REF = /^(?:(file|audio|video):)?((?:project-file|library-file):[A-Za-z0-9_+-]+|visualize:[A-Za-z0-9_+:-]+)(?:#.*)?$/;
const unslash = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
const refIn = (where: string): { as: string; ref: string } | null => {
  const m = REF.exec(unslash(where));
  return m ? { as: m[1] || (m[2].startsWith("visualize:") ? "figure" : ""), ref: m[2] } : null;
};
// A block's lines, each with whether it's code (a fence's, its own lines too).
function coded(md: string): { line: string; code: boolean }[] {
  let fence = "";
  return md.split("\n").map((line) => {
    const m = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length)) fence = "";
      return { line, code: true };
    }
    if (m) fence = m[1];
    return { line, code: !!m };
  });
}
// `f` on the words of a text that aren't code in it.
const outsideCode = (s: string, f: (words: string) => string): string => s.split(/(`+[^`]+?`+)/).map((x, i) => (i % 2 ? x : f(x))).join("");

const isWords = (b: GptBlock) => b.kind === "markdown" && (b.metadata?.stream_kind || "content") === "content";
// The files a page names, each once.
export function refsOf(blocks: GptBlock[]): string[] {
  const out = new Set<string>();
  for (const b of blocks.filter(isWords)) for (const l of coded(b.markdown)) if (!l.code) outsideCode(l.line, (s) => (([...s.matchAll(LINK)].forEach((m) => ((r) => r && out.add(r.ref))(refIn(m[3] ?? m[4] ?? ""))), s)));
  return [...out];
}

/* ---------- its words ---------- */

const CHARS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const entities = (s: string, row: boolean) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (all, d, x, name) => {
  const c = name ? CHARS[name.toLowerCase()] : ((n) => (n && n < 0x110000 ? String.fromCodePoint(n) : all))(d ? Number(d) : parseInt(x, 16));
  return row && c === "|" ? "\\|" : c;
});
// Its backslashes: ChatGPT's markdown puts one before each mark that's only a character. Ours has no such thing, so one
// goes where the character is taken for itself anyway, and where it would be a mark, the nearest that isn't goes in.
function plainMarks(s: string, row: boolean): string {
  const t = s.replace(/^(\s*)\\([#>+-])(?=\s)/, "$1\u2060$2").replace(/^(\s*)(\d+)\\([.)])(?=\s)/, "$1\u2060$2$3");
  const count = (c: string) => t.split(c).length - 1;
  return t.replace(/\\([!-/:-@[-`{-~])/g, (_, c: string, at: number) => {
    if (c === "|" && row) return "\\|";
    if (c === "*" && count("*") > 1) return "\u2217";
    if (c === "_" && count("_") > 1 && !/\w/.test(t[at - 1] || "")) return "\uff3f";
    if (c === "`" && count("`") > 1) return "\u02cb";
    return c;
  });
}
// Where each item of a list is, by what it's inside of: ChatGPT sets one in by the width of the mark over it (two, three
// or four spaces), ours by two a step.
function listsSet(lines: { line: string; code: boolean }[]): string[] {
  const at: number[] = [];
  let fence = 0;
  let inFence = false;
  return lines.map(({ line, code }) => {
    if (code) {
      const opens = !inFence && /^(\s*)(`{3,}|~{3,})/.exec(line);
      if (opens) fence = opens[1].length;
      const mark = /^\s*(`{3,}|~{3,})/.test(line);
      const out = line.replace(new RegExp(`^ {0,${fence}}`), "");
      if (mark) inFence = !inFence || !!line.trim().replace(/^(`{3,}|~{3,})/, "");
      return out;
    }
    inFence = false;
    const m = /^(\s*)((?:[-*+]|\d+[.)])\s+)(.*)$/.exec(line);
    if (!m) {
      if (line.trim() && !/^\s/.test(line)) at.length = 0;
      return line;
    }
    const indent = m[1].replace(/\t/g, "    ").length;
    while (at.length && indent < at[at.length - 1]) at.pop();
    const depth = at.length;
    at.push(indent + m[2].length);
    return `${"  ".repeat(Math.min(3, depth))}${m[2].trim()} ${m[3]}`;
  });
}

/* ---------- the doc ---------- */

export interface PageIn {
  id: string;
  title: string;
  url: string;
  blocks: GptBlock[];
  refs: Map<string, Ref>;
  threads: Obj[];
  // The pages that come with it, by id, with their titles; and the ones right inside it, in order.
  coming: Map<string, string>;
  inside: string[];
}
export interface PageOut {
  text: string;
  guide: string;
  files: Record<string, Buffer>;
  states: Record<string, unknown>;
  comments: { quote: string; resolved: boolean; msgs: { name: string; at: string; text: string }[] }[];
  notes: string[];
}
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "text/html": "html", "text/csv": "csv", "text/markdown": "md", "application/json": "json", "text/css": "css", "application/javascript": "js", "text/javascript": "js", "application/sql": "sql", "application/yaml": "yaml", "application/x-yaml": "yaml" };
const extOf = (type: string) => EXT[type.split(";")[0].trim().toLowerCase()] || (/^text\//.test(type) ? "txt" : "");

export function docOfPage(p: PageIn): PageOut {
  const out: PageOut = { text: "", guide: "", files: {}, states: {}, comments: [], notes: [] };
  const note = (s: string) => void (out.notes.includes(s) || out.notes.push(s));
  const kept = new Map<string, string>(); // a reference -> the doc's file it is
  const linked = new Set<string>(); // the pages inside it that its words link to
  const gone: string[] = [];

  // The doc's file for a reference, or null when only its name can come.
  function fileOf(ref: string, name: string): string | null {
    const was = kept.get(ref);
    if (was) return was;
    const r = p.refs.get(ref);
    if (!r || "why" in r || r.extracted) return null;
    const ext = extOf(r.type);
    const said = name.replace(/[\\/]/g, " ").trim();
    const file = noteFileName(ext && !new RegExp(`\\.(?:${ext}${ext === "jpg" ? "|jpeg" : ext === "txt" ? "|\\w{1,5}" : ""})$`, "i").test(said) ? `${said.slice(0, 60) || "file"}.${ext}` : said || "file", (x) => !!out.files[x]);
    out.files[file] = r.buf;
    kept.set(ref, file);
    return file;
  }
  const words = (s: string) => entities(unslash(s), false).replace(/[[\]\n]/g, " ").replace(/\s+/g, " ").trim();
  // A link, as ours has it. What has to be a block of its own (a picture, a file) goes in `apart`.
  function linkOf(bang: string, label: string, where: string, title: string, apart: Block[]): string {
    const name = words(label);
    const r = refIn(where);
    if (r) {
      const called = words(title) || name || (r.as === "figure" ? "Figure" : "File");
      const got = p.refs.get(r.ref);
      const file = fileOf(r.ref, called);
      if (r.as === "figure") {
        if (file) apart.push({ t: "img", src: `files/${file}`, alt: called });
        else gone.push(called), apart.push({ t: "p", md: `_${called} (a figure that's still on ChatGPT)_` });
        return "";
      }
      const picture = !!got && !("why" in got) && /^image\//.test(got.type);
      if (bang && file && picture) {
        apart.push({ t: "img", src: `files/${file}`, alt: name });
        return "";
      }
      // In a sentence a file stays a link there; alone, or put in as a file, it's a file's block.
      if (file && !bang) return `[${called}](files/${file})`;
      if (file) apart.push({ t: "file", label: called, href: `files/${file}` });
      else gone.push(called), bang ? apart.push({ t: "p", md: `[${called}](${p.url}) (${r.as === "video" ? "a video" : r.as === "audio" ? "a sound" : "a file"} on ChatGPT)` }) : 0;
      return file || bang ? "" : `${called} (a file on ChatGPT)`;
    }
    const to = unslash(where);
    const page = gptPageOf(to);
    if (page) {
      const t = p.coming.get(page);
      if (t != null) linked.add(page);
      return t != null ? `[${words(t) || "Untitled"}](${GPT_LINK}${page})` : `[${name || "A page on ChatGPT"}](https://chatgpt.com/space/${page})`;
    }
    if (/^(https?:|mailto:)/i.test(to)) return `[${name || to}](${to.replace(/[\s()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`;
    // A person, an app, a chat of theirs: there's nothing for it here but its name.
    return name.replace(/^@(?=\S)/, "");
  }
  function inline(s: string, apart: Block[], row = false): string {
    return outsideCode(s, (x) => {
      // Its links are made apart, so what's in their addresses isn't taken for marks.
      const links: string[] = [];
      let t = x.replace(LINK, (_, bang, label, a, b, title) => `\u0005${links.push(linkOf(bang, label, a ?? b ?? "", title || "", apart)) - 1}\u0006`);
      // A picture taken out of a sentence leaves one space, not two.
      t = t.replace(/ \u0005(\d+)\u0006(?= )/g, (all, i) => (links[i] ? all : ""));
      return entities(plainMarks(t, row), row).replace(/\u0005(\d+)\u0006/g, (_, i) => links[i]);
    });
  }

  // Links written by name, [words][1], whose addresses are anywhere on the page.
  const named = new Map<string, string>();
  for (const b of p.blocks.filter(isWords)) for (const l of coded(b.markdown)) ((m) => m && !l.code && named.set(m[1].toLowerCase(), m[2]))(/^\s{0,3}\[([^\]^]+)\]:\s*<?(\S+?)>?(?:\s+".*")?\s*$/.exec(l.line));

  const blocks: Block[] = [];
  const start = new Map<string, number>(); // a block of theirs -> its first one here
  for (const b of p.blocks) {
    if (b.kind === "agent_instructions") {
      out.guide = [out.guide, b.markdown.trim()].filter(Boolean).join("\n\n");
      continue;
    }
    if (!isWords(b)) {
      note("Notes ChatGPT keeps beside the page for itself aren't in it.");
      continue;
    }
    start.set(b.id, blocks.length);
    const meta: Obj = b.metadata || {};
    const call = /^\s*>\s*\\?\[!CALLOUT\\?\][^\S\n]*(\S*)/.exec(b.markdown);
    if (call) {
      const apart: Block[] = [];
      const said = b.markdown.split("\n").slice(1).map((l) => l.replace(/^\s*>\s?/, "")).join("\n");
      const lines = listsSet(coded(said)).map((l) => inline(l, apart)).join("\n").split(/\n\s*\n/).flatMap((para) => parseBlocks(para));
      blocks.push({ t: "callout", emoji: call[1] || "💡", md: lines.map((x) => (x.t === "ul" || x.t === "ol" ? `• ${x.md}` : x.t === "todo" ? `${x.done ? "✓" : "○"} ${x.md}` : x.md || "")).filter(Boolean).join("\n") }, ...apart);
      continue;
    }
    const apart: Block[] = [];
    const lines = coded(b.markdown).filter((l) => l.code || !/^\s{0,3}\[[^\]^]+\]:\s*\S+/.test(l.line));
    const set = listsSet(lines);
    const md = set.map((l, i) => (lines[i].code ? l : inline(named.size ? outsideCode(l, (s) => s.replace(/\[([^[\]]+)\]\[([^[\]]*)\]/g, (all, t, n) => ((u) => (u ? `[${t}](${u})` : all))(named.get((n || t).toLowerCase())))) : l, apart, /^\s*\|/.test(l)))).join("\n");
    const own = parseBlocks(md).filter((x) => x.md || !["p", "ul", "ol", "todo", "quote"].includes(x.t) || x.t === "todo");
    // A code block's longer fence, a prompt: as ours has them. What it was alone, it's still.
    const widths: (number | null)[][] = Array.isArray(meta.tableWidths) ? meta.tableWidths : [];
    own.filter((x) => x.t === "table").forEach((x, i) => {
      const w = widths[i];
      if (Array.isArray(w) && w.some((v) => Number(v) > 0)) x.widths = x.rows![0].map((_, j) => Math.round(Number(w[j])) || 0);
    });
    const pic = apart.length === 1 && apart[0].t === "img" ? (apart[0].src!.endsWith(".html") ? meta.visualization : meta.image) : null;
    if (pic) {
      if (Number(pic.width) > 0 && (!apart[0].src!.endsWith(".html") || Number(pic.width) < 640)) apart[0].width = Math.round(Number(pic.width));
      if (pic.alignment === "center" || pic.alignment === "right") apart[0].at = pic.alignment;
      if (pic.crop && Object.values(pic.crop).some((v) => Number(v) > 0)) note(`"${apart[0].alt || "A picture"}" is cropped on ChatGPT, and whole here.`);
    }
    // What was set in a figure, when it was set in this very file.
    const state = meta.visualization_state;
    const at = /visualize\\?:([A-Za-z0-9_+\\:-]+)/.exec(b.markdown)?.[1].replace(/\\/g, "");
    if (state?.state != null && apart[0]?.src && (!state.file_id || state.file_id === at)) out.states[apart[0].src.replace("files/", "")] = state.state;
    blocks.push(...own, ...apart);
  }
  // The pages inside it that its words don't name: a link to each, at its end.
  for (const id of p.inside) if (!linked.has(id) && p.coming.has(id)) blocks.push({ t: "p", md: `[${words(p.coming.get(id)!) || "Untitled"}](${GPT_LINK}${id})` });
  if (gone.length) note(`${[...new Set(gone)].slice(0, 5).map((x) => `"${x}"`).join(", ")}${new Set(gone).size > 5 ? ` and ${new Set(gone).size - 5} more` : ""}: ChatGPT doesn't hand ${new Set(gone).size === 1 ? "that file" : "those files"} over, so ${new Set(gone).size === 1 ? "it's" : "they're"} still there.`);
  out.text = joinBlocks(blocks);

  /* ---------- what was said on it ---------- */

  const first = (id: string): string => {
    const i = start.get(id);
    const b = i == null ? null : blocks[i];
    return b ? plainText(b.t === "table" ? b.rows?.[0]?.[0] || "" : b.md || b.alt || "").split("\n")[0].slice(0, 300).trim() : "";
  };
  const when = (x: Obj) => String(x?.createdAt || "");
  for (const t of [...p.threads].sort((a, b) => when(a).localeCompare(when(b)))) {
    const msgs = (Array.isArray(t.messages) ? t.messages : []).filter((m: Obj) => !m.deletedAt && String(m.body || "").trim()).sort((a: Obj, b: Obj) => when(a).localeCompare(when(b)));
    if (!msgs.length) continue;
    const picked = t.selectionContext?.status === "attached" ? plainText(inline(String(t.selectionContext.text || "").split("\n")[0], [])).trim() : "";
    const target = t.target?.blockId || t.selectionContext?.start?.blockId || t.target?.anchor?.blockId || "";
    out.comments.push({
      quote: picked || first(String(target)),
      resolved: t.state === "resolved",
      msgs: msgs.map((m: Obj) => ({ name: m.authorType === "agent" ? "ChatGPT" : String(m.author?.displayName || "Someone"), at: when(m), text: String(m.body).split("\n").map((l: string) => inline(l, [])).join("\n").trim() })),
    });
  }
  return out;
}
