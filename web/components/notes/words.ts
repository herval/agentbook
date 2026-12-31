// A doc's words as its comments have them. A comment is kept with the words it's on, as they read on the page, and found there
// again by them: each line's, one under another, with a date and an agent's name among them as they're shown. The editor
// (@open-relics/react) says what the doc's lines are, and is told where something is by their letters. No DOM, so a test
// can run it.
import type { DocLine, DocPart, DocThing } from "@open-relics/react/editor";
import { dateWords } from "../../lib/notes-md.ts";

// Letters of a line, and what they are among the doc's words. A date or a name is one thing (`whole`): nobody has a part of it.
interface Run {
  from: number;
  to: number;
  at: number;
  size: number;
  whole: boolean;
}
export interface Words {
  text: string;
  lines: readonly DocLine[];
  // By line: the runs of its words, and from where to where it is in the text. Nothing for one that isn't words.
  runs: readonly (readonly Run[])[];
  spans: readonly (readonly [from: number, to: number] | null)[];
  // Which line has an id (and a cell).
  index: ReadonlyMap<string, number>;
  // The letters alone, with no space among them, and where each is in the text.
  bare: () => { text: string; at: readonly number[] };
}

const keyOf = ({ id, cell }: Pick<DocLine, "id" | "cell">) => `${id} ${cell ?? ""}`;
const DATE = /^\[\[(\d{4}-\d{2}-\d{2})\]\]$/;
const CHOICE = /^\[\[[^[\]|:\n]+:\s*([^[\]\n]+)\]\]$/;
// What one thing among the words says: a date and a choice do. A formula, a picture, a box to tick and a footnote's number don't.
function reads({ kind, source }: DocThing): string {
  if (kind !== "chip") return "";
  const date = DATE.exec(source)?.[1];
  return date ? dateWords(date) : (CHOICE.exec(source)?.[1].trim() ?? "");
}
// Shown as something other than words: a file or a doc on a line of its own, the contents, a picture.
const isApart = ({ card, lang, text, things }: DocLine) =>
  !!card || lang === "toc" || (things.size > 0 && !text.replaceAll("\ufffc", "").trim() && [...things.values()].every(({ kind }) => kind === "image"));

// `nameOf`: what a name after an @ reads as ("Claude Code", for claude-code), or nothing for one that's only drawn.
export function wordsOf(lines: readonly DocLine[], nameOf: (name: string) => string): Words {
  const runs: Run[][] = [];
  const spans: ([number, number] | null)[] = [];
  let text = "";
  for (const line of lines) {
    const own: Run[] = [];
    runs.push(own);
    if (isApart(line)) {
      spans.push(null);
      continue;
    }
    const start = text.length;
    const add = (from: number, to: number, says: string, whole = false) => {
      if (!says) return;
      own.push({ from, to, at: text.length, size: says.length, whole });
      text += says;
    };
    // What isn't its letters as they are, by where that starts.
    const other = new Map<number, [to: number, says: string]>();
    for (const [at, thing] of line.things) other.set(at, [at + 1, reads(thing)]);
    for (const [from, to] of line.names) {
      const name = nameOf(line.text.slice(from + 1, to));
      other.set(from, [to, name && `@${name}`]);
    }
    // A list in a table's cell is written in its words, and its signs and boxes aren't any.
    for (const [from, to] of line.signs ?? []) other.set(from, [to, ""]);
    let at = line.sign ?? 0;
    for (const from of [...other.keys()].sort((a, b) => a - b)) {
      if (from < at) continue;
      add(at, from, line.text.slice(at, from));
      const [to, says] = other.get(from)!;
      add(from, to, says, true);
      at = to;
    }
    add(at, line.text.length, line.text.slice(at));
    spans.push([start, text.length]);
    text += "\n";
  }
  let bare: ReturnType<Words["bare"]> | undefined;
  const letters = () => {
    const at = [...text.matchAll(/\S/g)].map((m) => m.index);
    return { text: at.map((i) => text[i]).join(""), at };
  };
  return { text, lines, runs, spans, index: new Map(lines.map((line, i) => [keyOf(line), i])), bare: () => (bare ??= letters()) };
}

// Each place that a quote has among them. One whose line was put together, or broken in two, since is found by its letters.
function placesOf(words: Words, quote: string): [from: number, to: number][] {
  const all = (text: string, find: string) => {
    const out: number[] = [];
    for (let k = text.indexOf(find); k >= 0; k = text.indexOf(find, k + 1)) out.push(k);
    return out;
  };
  const as = all(words.text, quote).map((k): [number, number] => [k, k + quote.length]);
  const find = quote.replace(/\s+/g, "");
  if (as.length || !find) return as;
  const { text, at } = words.bare();
  return all(text, find).map((k) => [at[k], at[k + find.length - 1] + 1]);
}
// Where a comment's words are: the `nth` of their places, the last when there are fewer by now, or null when they aren't there.
export function placeOf(words: Words, quote: string, nth = 0): [from: number, to: number] | null {
  const all = quote ? placesOf(words, quote) : [];
  return all[Math.min(nth, all.length - 1)] ?? null;
}
// Which of the places of a quote the one that starts at `at` is.
export const nthOf = (words: Words, quote: string, at: number): number => placesOf(words, quote).filter(([from]) => from < at).length;

// The letters of the doc's lines that some of the words are.
export function partsOf({ lines, runs, spans }: Words, from: number, to: number): DocPart[] {
  return lines.flatMap(({ id, cell }, i): DocPart[] => {
    const span = spans[i];
    const some = span && span[0] < to && span[1] > from ? runs[i].filter(({ at, size }) => at < to && at + size > from) : [];
    if (!some.length) return [];
    const [first, last] = [some[0], some.at(-1)!];
    const start = first.whole ? first.from : first.from + Math.max(0, from - first.at);
    const end = last.whole ? last.to : last.from + Math.min(last.size, to - last.at);
    return [{ id, ...(cell && { cell }), from: start, to: end }];
  });
}
// What's selected, as a comment quotes it, and where that starts among the words (-1 when none of it is).
export function quoteOf({ text, runs, index }: Words, parts: readonly DocPart[]): { quote: string; at: number } {
  let [at, end] = [-1, -1];
  for (const part of parts)
    for (const run of runs[index.get(keyOf(part)) ?? -1] ?? []) {
      const [from, to] = [Math.max(part.from, run.from), Math.min(part.to, run.to)];
      if (from >= to) continue;
      if (at < 0) at = run.whole ? run.at : run.at + from - run.from;
      end = run.whole ? run.at + run.size : run.at + to - run.from;
    }
  return { quote: at < 0 ? "" : text.slice(at, end), at };
}

// A block's words, all of its lines', and where they start.
export function blockWords({ text, lines, spans }: Words, id: number): { quote: string; at: number } {
  const own = spans.filter((span, i) => span && lines[i].id === id) as [number, number][];
  return own.length ? { quote: text.slice(own[0][0], own.at(-1)![1]), at: own[0][0] } : { quote: "", at: -1 };
}
// The same for one that may have none (a figure): then those of the nearest line that has some, or null in a doc with no words.
export function nearWords(words: Words, id: number): { quote: string; at: number } | null {
  const own = blockWords(words, id);
  if (own.quote.trim()) return own;
  const { text, lines, spans } = words;
  const i = lines.findIndex((line) => line.id === id);
  const far = (k: number) => Math.abs(k - Math.max(0, i));
  const near = spans.map((_, k) => k).sort((a, b) => far(a) - far(b) || a - b);
  const span = spans[near.find((k) => spans[k] && text.slice(...spans[k]!).trim()) ?? -1];
  return span ? { quote: text.slice(...span), at: span[0] } : null;
}
