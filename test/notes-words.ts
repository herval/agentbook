#!/usr/bin/env node
// A doc's words as its comments have them (web/components/notes/words.ts): what the editor's lines read as, where a
// quote is in them, and which letters of which lines that is, with dates, names, pictures, formulas, a table's cells and
// the lists in them. Run: node test/notes-words.ts

import type { DocLine, DocThing } from "@open-relics/react/editor";
import { blockWords, nearWords, nthOf, partsOf, placeOf, quoteOf, wordsOf } from "../web/components/notes/words.ts";

const check = (ok: unknown, what: string, got?: unknown) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok || got === undefined ? "" : `\n      ${JSON.stringify(got)}`}`);
  if (!ok) process.exitCode = 1;
};
const same = (got: unknown, want: unknown, what: string) => check(JSON.stringify(got) === JSON.stringify(want), what, got);

// A line as the editor says it: `{…}` in its text is one thing, by what's between, and `more` whatever else it has.
const ONE = "\ufffc";
const KINDS: [RegExp, DocThing["kind"]][] = [
  [/^\[\[/, "chip"],
  [/^\$/, "math"],
  [/^!\[/, "image"],
  [/^\[\^/, "note"],
  [/^\[[ x]\]/, "check"],
];
function line(id: number, says: string, more: Partial<DocLine> = {}): DocLine {
  const things = new Map<number, DocThing>();
  let text = "";
  for (const part of says.split(/(\{[^{}]*\})/)) {
    const source = /^\{(.*)\}$/.exec(part)?.[1];
    if (source === undefined) text += part;
    else {
      things.set(text.length, { kind: KINDS.find(([like]) => like.test(source))?.[1] ?? "chip", source, says: source });
      text += ONE;
    }
  }
  const names = [...text.matchAll(/@[\w-]+/g)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  return { id, kind: "text", text, things, names, ...more };
}
const NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };
const words = (...lines: DocLine[]) => wordsOf(lines, (name) => NAMES[name] ?? "");
// A quote's letters, as the editor would mark them: each part by its line and what it covers there.
const marked = (all: ReturnType<typeof words>, quote: string, nth = 0) => {
  const at = placeOf(all, quote, nth);
  return at && partsOf(all, ...at).map(({ id, cell, from, to }) => [cell ? `${id}:${cell}` : id, from, to]);
};

/* ---------- what the lines read as ---------- */

{
  const all = words(line(1, "Launch plan"), line(2, "Due {[[2026-12-15]]}, now {[[Status: Doing]]}."), line(3, "Ask @claude-code or @alice"));
  same(all.text, "Launch plan\nDue Dec 15, 2026, now Doing.\nAsk @Claude Code or \n", "a date and a choice read as they're shown, an agent by its name, and nothing for a name that's only drawn");
  same(marked(all, "Dec 15, 2026"), [[2, 4, 5]], "a date is one letter of its line");
  same(marked(all, "15, 2026, now"), [[2, 4, 10]], "and whole where a quote has only some of it");
  same(marked(all, "Claude Code or"), [[3, 4, 19]], "and so is a name");
  same(marked(all, "plan\nDue"), [[1, 7, 11], [2, 0, 3]], "a quote over two lines is a part of each");
}
{
  const all = words(line(1, "So {$x^2$} is{[^1]} small"), line(2, "{![A map](files/map.png)}"), line(3, "Contents", { kind: "code", lang: "toc" }), line(4, "Budget", { card: "files/budget.csv" }), line(5, "💡 Mind the gap", { sign: 3 }));
  same(all.text, "So  is small\nMind the gap\n", "a formula, a footnote's number, a picture, the contents, a file and a callout's sign aren't words");
  same(marked(all, "Mind"), [[5, 3, 7]], "a callout's words are found behind its sign");
  same(marked(all, "is small"), [[1, 5, 14]], "and words over a footnote's number are one part");
}
{
  // `- milk\n- eggs` in a cell: what a list's lines start with is told by the editor (`signs`).
  const cell = line(7, "- milk\n- {[ ]} eggs", { cell: [1, 0], signs: [[0, 2], [7, 11]] });
  const all = words(line(7, "Buy", { cell: [0, 0] }), cell, line(7, "Two", { cell: [1, 1] }));
  same(all.text, "Buy\nmilk\neggs\nTwo\n", "the signs and boxes of a list in a cell aren't words, and each item is a line");
  same(marked(all, "milk\neggs"), [["7:1,0", 2, 15]], "a quote over two items of a cell is one part of the cell");
  same(marked(all, "eggs\nTwo"), [["7:1,0", 11, 15], ["7:1,1", 0, 3]], "and one over two cells a part of each");
}

/* ---------- finding a quote ---------- */

{
  const all = words(line(1, "TBD, then TBD"), line(2, "and TBD"));
  same([0, 1, 2, 9].map((nth) => marked(all, "TBD", nth)), [[[1, 0, 3]], [[1, 10, 13]], [[2, 4, 7]], [[2, 4, 7]]], "a quote is at the place it was, or the last there is");
  same([0, 5, 10, 18].map((at) => nthOf(all, "TBD", at)), [0, 1, 1, 2], "which place that is goes by how many stand before it");
  same(marked(all, "gone"), null, "words that aren't there have no place");
  same(marked(all, ""), null, "nor does a quote with none");
}
{
  // Its line was broken in two, or put together with the next, since.
  const all = words(line(1, "The first"), line(2, "half of it"), line(3, "and the rest"));
  same(marked(all, "first half"), [[1, 4, 9], [2, 0, 4]], "a line broken in two still has the quote");
  same(marked(all, "it\n\nand the"), [[2, 8, 10], [3, 0, 7]], "however its lines were apart");
  same(marked(words(line(1, "The first half")), "first\nhalf"), [[1, 4, 14]], "and so has one that was put together");
}

/* ---------- quoting what's selected ---------- */

{
  const all = words(line(1, "Due {[[2026-12-15]]} at noon"), line(2, "Ask @claude-code"), line(3, "💡 Mind the gap", { sign: 3 }));
  same(quoteOf(all, [{ id: 1, from: 0, to: 8 }]), { quote: "Due Dec 15, 2026 at", at: 0 }, "a selection is quoted as it reads");
  same(quoteOf(all, [{ id: 1, from: 9, to: 13 }, { id: 2, from: 0, to: 6 }]), { quote: "noon\nAsk @Claude Code", at: 20 }, "with the whole of a name that it has some of");
  same(quoteOf(all, [{ id: 3, from: 0, to: 7 }]), { quote: "Mind", at: all.text.indexOf("Mind") }, "and without a callout's sign");
  same(quoteOf(all, [{ id: 1, from: 3, to: 3 }]), { quote: "", at: -1 }, "a caret has no words");
  same(quoteOf(all, [{ id: 9, from: 0, to: 4 }]), { quote: "", at: -1 }, "nor has a line that's gone");
  // What's quoted is found again where it was selected.
  const parts = [{ id: 1, from: 4, to: 8 }, { id: 2, from: 0, to: 16 }];
  const { quote, at } = quoteOf(all, parts);
  same(marked(all, quote, nthOf(all, quote, at)), [[1, 4, 13], [2, 0, 16]], "two parts apart are one quote, with what's between them");
}

/* ---------- a block ---------- */

{
  const picture = line(3, "{![A map](files/map.png)}");
  const all = words(line(1, "One"), line(2, "Two", { cell: [0, 0] }), line(2, "Three", { cell: [0, 1] }), picture, line(4, " "), line(5, "Four"));
  same(blockWords(all, 2), { quote: "Two\nThree", at: 4 }, "a table's words are all of its cells'");
  same(blockWords(all, 3), { quote: "", at: -1 }, "a picture has none");
  same(nearWords(all, 3), { quote: "Three", at: 8 }, "a comment on one is with the nearest words");
  same(nearWords(words(line(1, "One"), line(2, " "), picture, line(5, "Four")), 3), { quote: "Four", at: 6 }, "the ones after it when those are nearer");
  same(nearWords(words(picture), 3), null, "and there are none in a doc of pictures");
}
