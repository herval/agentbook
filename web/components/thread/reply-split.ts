// Where a reply folds, if it does. A reply's words are what its agent wants read, so most never fold, and what shows
// never leans on what doesn't. It folds at a line of its own with only `---` on it (its agent's "details under here"),
// or, without one, only when it's long (past FOLD_AT words): then after at least KEEP words, at the end of a block (a
// paragraph, a whole list, table or code block), with the block a line ending in ":" leads into, and never for less
// than MIN_MORE words, which aren't worth a click. Pure, for the page and its tests.
import { plural } from "../../../plugin/shared/text.ts";

export const FOLD_AT = 220;
const KEEP = 150;
const MIN_MORE = 60;

// Its words, a ```mermaid block's not among them: it's drawn as a diagram, read at a glance, not word by word.
const MERMAID_BLOCK = /^(`{3,}|~{3,})[ \t]*mermaid\b[^\n]*\n[\s\S]*?^\1[ \t]*$/gim;
export const wordsIn = (t: string) => (String(t || "").replace(MERMAID_BLOCK, "").match(/[\p{L}\p{N}]+/gu) || []).length;

export interface ReplySplit {
  // What shows.
  lead: string;
  // What folds, and how many words it has.
  more: string;
  words: number;
  // What's in it, by its headings and bold labels ("**Quota:**"), for the button that opens it.
  topics: string[];
}

const FENCE = /^\s*(`{3,}|~{3,})/;
const ITEM = /^\s*([-*+]|\d+[.)])\s/;
const RULE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;

// Its blocks, split at blank lines outside code fences; a list stays one block, even with blank lines between its
// items, and so does what's indented under one.
function blocksOf(text: string): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let fence = "";
  const flush = () => {
    if (!cur.length) return;
    const prev = out[out.length - 1];
    if (prev && ITEM.test(prev[0]) && (ITEM.test(cur[0]) || /^\s{2,}\S/.test(cur[0]))) prev.push("", ...cur);
    else out.push(cur);
    cur = [];
  };
  for (const l of text.split("\n")) {
    const f = FENCE.exec(l);
    if (fence) {
      cur.push(l);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = "";
      continue;
    }
    if (f) fence = f[1];
    if (!l.trim() && !fence) flush();
    else cur.push(l);
  }
  flush();
  return out;
}

const join = (bs: string[][]) => bs.map((b) => b.join("\n")).join("\n\n").trim();

function topicsOf(more: string): string[] {
  const out: string[] = [];
  for (const l of more.split("\n")) {
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(l) || /^\s*(?:(?:[-*+]|\d+[.)])\s+)?\*\*([^*]{2,48}?)\*\*/.exec(l);
    const t = m?.[1].replace(/[`*_]/g, "").replace(/[:.\s]+$/, "").trim();
    if (t && !out.includes(t)) out.push(t);
    if (out.length === 3) break;
  }
  return out;
}

function split(lead: string, more: string): ReplySplit | null {
  if (!lead || !more) return null;
  return { lead, more, words: wordsIn(more), topics: topicsOf(more) };
}

export function splitReply(text: string): ReplySplit | null {
  const t = String(text || "").trim();
  if (!t) return null;
  const bs = blocksOf(t);
  // Its agent's own line: under a blank line, as Markdown has a rule (right under a line of text, `---` underlines it).
  const at = bs.findIndex((b, i) => i > 0 && RULE.test(b[0]));
  if (at > 0) return split(join(bs.slice(0, at)), join([bs[at].slice(1), ...bs.slice(at + 1)].filter((b) => b.length)));
  if (wordsIn(t) <= FOLD_AT) return null;
  let kept = 0;
  let n = 0;
  while (n < bs.length && kept < KEEP) kept += wordsIn(bs[n++].join("\n"));
  while (n < bs.length && /:\s*$/.test(bs[n - 1][bs[n - 1].length - 1])) n++;
  const more = join(bs.slice(n));
  if (wordsIn(more) < MIN_MORE) return null;
  return split(join(bs.slice(0, n)), more);
}

// What the button that opens it says: what's in it, when its agent named its parts, and how long it is.
export const foldLabel = (sp: ReplySplit) => (sp.topics.length ? `More on ${sp.topics.join(", ")} · ${plural(sp.words, "word")}` : `The rest, ${plural(sp.words, "word")}`);
