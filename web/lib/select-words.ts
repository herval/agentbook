// Words in what's on screen (a file in the viewer, a reply): what a selection takes, and where those words are again
// once what they're in was drawn another time. Found by the words, not by where they were, so a comment on them stays
// on them when an agent writes the file again. For the comments on them (word-comments.ts).
import { WORDS_CUT } from "./said.ts";

// What isn't words of it: buttons but a path's, a formula's second copy, what agentbook puts there.
const NOT_WORDS = "svg, style, script, iframe, video, audio, time, .katex-mathml, .md-code-acts, button:not(.md-path), [data-no-words]";
const IN_LINE = new Set(["A", "ABBR", "B", "BUTTON", "CITE", "CODE", "DEL", "EM", "I", "INS", "KBD", "LABEL", "MARK", "Q", "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "U", "VAR"]);

export interface Words {
  root: Element;
  text: string;
  nodes: { node: Text; at: number }[];
}
// The words in `root`, a block on a line of its own.
export function wordsIn(root: Element): Words {
  let text = "";
  const nodes: Words["nodes"] = [];
  const apart = (by: string) => {
    if (text && !text.endsWith("\n")) text += by;
  };
  const read = (el: Element) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n instanceof Text) {
        if (!n.data) continue;
        nodes.push({ node: n, at: text.length });
        text += n.data;
      } else if (n instanceof Element && !n.matches(NOT_WORDS)) {
        if (n.tagName === "BR") text += "\n";
        else if (IN_LINE.has(n.tagName) && !n.classList.contains("ln")) read(n);
        else {
          const by = /^T[DH]$/.test(n.tagName) ? "\t" : "\n";
          apart(by);
          read(n);
          apart(by);
        }
      }
    }
  };
  read(root);
  return { root, text, nodes };
}
function rangeOf(w: Words, from: number, to: number): Range | null {
  const first = w.nodes.find((x) => x.at + x.node.length > from);
  const last = w.nodes.findLast((x) => x.at < to);
  if (!first || !last || first.at >= to) return null;
  const r = document.createRange();
  r.setStart(first.node, Math.max(0, from - first.at));
  r.setEnd(last.node, Math.min(last.node.length, to - last.at));
  return r;
}

// The same words, whatever space is between them.
const spaced = (s: string) => s.trim().split(/\s+/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
type Place = [from: number, to: number];
// Everywhere `quote` is. One cut in the middle (said.ts) is where its two ends are.
function placesOf(text: string, quote: string): Place[] {
  const ends = quote.split(WORDS_CUT).map(spaced);
  if (!ends[0]) return [];
  return [...text.matchAll(new RegExp(ends.join("[\\s\\S]*?"), "g"))].map((m) => [m.index, m.index + m[0].length]);
}
// The `nth` place the words are, or where they are now when there are fewer.
export function findWords(w: Words, quote: string, nth = 0): Range | null {
  const all = placesOf(w.text, quote);
  const at = all[Math.min(nth, all.length - 1)];
  return at ? rangeOf(w, ...at) : null;
}

const lineOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>(".ln[data-n]")?.dataset.n || "";
const AROUND = 48;
const NTH = /^place (\d+) of \d+$/;
export interface Picked {
  quote: string;
  nth: number;
  where: string;
  range: Range;
}
// What a selection takes in `root`: whole words, no space at its ends, which of the places with the same words it is, and
// what tells its agent that (`where`): its lines, or, for words that are there more than once, what's around them.
export function pickWords(root: Element, sel: Range): Picked | null {
  const w = wordsIn(root);
  const { text } = w;
  const inside = w.nodes.filter((x) => sel.intersectsNode(x.node));
  const [first, last] = [inside[0], inside.at(-1)];
  if (!first) return null;
  let from = first.at + (first.node === sel.startContainer ? sel.startOffset : 0);
  let to = last.at + (last.node === sel.endContainer ? sel.endOffset : last.node.length);
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  if (from >= to) return null;
  // Not for a script that puts no space between its words: the whole sentence would go.
  const letter = (c = "") => /[\p{L}\p{N}_]/u.test(c) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(c);
  while (from > 0 && letter(text[from]) && letter(text[from - 1])) from--;
  while (to < text.length && letter(text[to - 1]) && letter(text[to])) to++;
  const range = rangeOf(w, from, to);
  const quote = text.slice(from, to);
  const all = placesOf(text, quote);
  const nth = Math.max(0, all.findIndex(([a]) => a === from));
  if (!range) return null;
  const lines = [lineOf(range.startContainer), lineOf(range.endContainer)];
  let where = "";
  if (lines[0]) where = lines[0] === lines[1] ? `line ${lines[0]}` : `lines ${lines[0]}–${lines[1]}`;
  else if (all.length > 1) {
    const before = text.slice(text.lastIndexOf("\n", from - 1) + 1, from);
    const end = text.indexOf("\n", to);
    const after = text.slice(to, end < 0 ? undefined : end);
    const [b, a] = [before.length > AROUND ? `…${before.slice(-AROUND).replace(/^\S*\s/, "")}` : before.trimStart(), after.length > AROUND ? `${after.slice(0, AROUND).replace(/\s\S*$/, "")}…` : after.trimEnd()];
    where = quote.includes("\n") || !`${b}${a}`.trim() ? `place ${nth + 1} of ${all.length}` : `in “${b}${quote}${a}”`;
  }
  return { quote, nth, where, range };
}
// Where words a message quotes are, by what it says of where they were.
export function findQuoted(w: Words, quote: string, where = ""): Range | null {
  const n = NTH.exec(where);
  if (n) return findWords(w, quote, Number(n[1]) - 1);
  const all = placesOf(w.text, quote);
  const around = /^in “…?(.*?)…?”$/s.exec(where)?.[1];
  const near = around ? placesOf(w.text, around)[0] : null;
  const line = /^lines? (\d+)/.exec(where)?.[1];
  const at = all.find(([a, b]) => (near ? a >= near[0] && b <= near[1] : line && lineOf(rangeOf(w, a, b)?.startContainer ?? null) === line)) || all[0];
  return at ? rangeOf(w, ...at) : null;
}
// Whether a point is on these words.
export const onWords = (r: Range, x: number, y: number) => [...r.getClientRects()].some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
