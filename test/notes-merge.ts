#!/usr/bin/env node
// Two changes of one doc, put together (plugin/shared/notes-merge.ts): cases with a known right answer, then random
// changes of this repo's own docs, in which no words either side wrote may be lost and none may be there twice; what
// becomes of a clash, and of places in the text (a suggestion's words, the cursor). Run: node test/notes-merge.ts

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asSuggestion, mergeText, movedNth, movedOff } from "../plugin/shared/notes-merge.ts";
import { joinBlocks, joinParts, parseBlocks, partsOf, standardMd } from "../plugin/shared/notes-md.ts";

const check = (ok: unknown, what: string, got?: unknown) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok || got === undefined ? "" : `\n      ${JSON.stringify(got)}`}`);
  if (!ok) process.exitCode = 1;
};
// A text as this app writes it from its blocks.
const tidy = (md: string): string => joinBlocks(parseBlocks(md));
const keysOf = (md: string) => {
  const { text, at } = joinParts(partsOf(md));
  return at.map(([from, to]) => text.slice(from, to));
};

/* ---------- cases ---------- */

const T = "| Name | Cost |\n| --- | --- |\n| One | 1 |\n| Two | 2 |";
// What it was, what `a` and `b` made of it, and what it should be: `b` is what's there already.
const CASES: [string, string, string, string, string][] = [
  ["paragraphs apart", "A one\n\nB two\n\nC three", "A one, mine\n\nB two\n\nC three", "A one\n\nB two\n\nC three, theirs", "A one, mine\n\nB two\n\nC three, theirs"],
  ["paragraphs next to each other", "A one\n\nB two", "A one, mine\n\nB two", "A one\n\nB two, theirs", "A one, mine\n\nB two, theirs"],
  ["list items next to each other", "- milk\n- eggs\n- bread", "- milk, oat\n- eggs\n- bread", "- milk\n- eggs, six\n- bread", "- milk, oat\n- eggs, six\n- bread"],
  ["one ticks a to-do, one rewords it", "- [ ] call the bank", "- [x] call the bank", "- [ ] call the bank today", "- [x] call the bank today"],
  ["each adds an item at the end", "- milk", "- milk\n- eggs", "- milk\n- bread", "- milk\n- bread\n- eggs"],
  ["each adds the same paragraph", "A one", "A one\n\nSame new", "A one\n\nSame new", "A one\n\nSame new"],
  ["one paragraph, words apart", "The quick brown fox jumps over the lazy dog", "The very quick brown fox jumps over the lazy dog", "The quick brown fox jumps over the sleepy dog", "The very quick brown fox jumps over the sleepy dog"],
  ["both type at the end of one paragraph", "So far", "So far we know little", "So far it works", "So far it works we know little"],
  ["both type before its full stop", "So far.", "So far, we know little.", "So far, it works.", "So far, it works, we know little."],
  ["words put in beside ones the other changed", "It ships on Monday", "It ships on Monday at noon", "It ships on Tuesday", "It ships on Tuesday at noon"],
  ["one takes out the paragraph the other changes", "A one\n\nB two words here", "A one", "A one\n\nB two words here, changed", "A one\n\nB two words here, changed"],
  ["one takes an item out of the list it's in, the other rewords it", "- The first one\n    - The second, under it\n\nThe end", "- The first one\n\nThe end\n\n- The second, under it", "- The first one\n    - The second, no longer under it\n\nThe end", "- The first one\n\nThe end\n\n- The second, no longer under it"],
  ["one splits a paragraph, the other types at its end", "First half here. Second half here.", "First half here.\n\nSecond half here.", "First half here. Second half here. And more.", "First half here.\n\nSecond half here. And more."],
  ["one joins two paragraphs, the other changes the second", "First half.\n\nSecond half here.", "First half. Second half here.", "First half.\n\nSecond part here.", "First half. Second part here."],
  ["the same, the other way round", "First half.\n\nSecond half here.", "First half.\n\nSecond part here.", "First half. Second half here.", "First half. Second part here."],
  ["one moves a paragraph, the other changes it", "Intro words\n\nThe plan has three parts\n\nThe end words", "The plan has three parts\n\nIntro words\n\nThe end words", "Intro words\n\nThe plan has four parts\n\nThe end words", "The plan has four parts\n\nIntro words\n\nThe end words"],
  ["two cells of one table", T, T.replace("| 1 |", "| 10 |"), T.replace("Two", "Deux"), T.replace("| 1 |", "| 10 |").replace("Two", "Deux")],
  ["a column added, a cell changed", T, "| Name | Cost | Who |\n| --- | --- | --- |\n| One | 1 | Ann |\n| Two | 2 | Bo |", T.replace("| 2 |", "| 22 |"), "| Name | Cost | Who |\n| --- | --- | --- |\n| One | 1 | Ann |\n| Two | 22 | Bo |"],
  ["each adds a row", T, `${T}\n| Three | 3 |`, `${T}\n| Four | 4 |`, `${T}\n| Four | 4 |\n| Three | 3 |`],
  ["bold on words the other takes out", "a big red fox ran", "a **big** red fox ran", "a big fox ran", "a **big** fox ran"],
  ["a paragraph made a heading, reworded by the other", "Costs and dates", "## Costs and dates", "Costs and due dates", "## Costs and due dates"],
  ["two lines of some code", "```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```", "```js\nconst a = 10;\nconst b = 2;\nconst c = 3;\n```", "```js\nconst a = 1;\nconst b = 2;\nconst c = 30;\n```", "```js\nconst a = 10;\nconst b = 2;\nconst c = 30;\n```"],
  ["nothing changed by one", "* a\n* b", "* a\n* b", "- a\n- b\n- c", "- a\n- b\n- c"],
  ["what neither changed stays as it's written", "* one\n* two\n\n\nLines that\ngo on\n\nSetext\n===\n\n+ x", "* one, mine\n* two\n\n\nLines that\ngo on\n\nSetext\n===\n\n+ x", "* one\n* two\n\n\nLines that\ngo on\n\nSetext\n===\n\n+ x\n+ y", "* one, mine\n* two\n\n\nLines that\ngo on\n\nSetext\n===\n\n+ x\n+ y"],
  ["words apart in lines that go on, as they're written", "* The quick\n  brown fox jumps\n* two", "* The very quick\n  brown fox jumps\n* two", "* The quick\n  brown fox hops\n* two", "* The very quick\n  brown fox hops\n* two"],
  ["one writes a paragraph's lines anew, the other changes a word", "The quick\nbrown fox jumps", "The very quick brown fox jumps", "The quick\nbrown fox hops", "The very quick brown fox hops"],
  ["code in a step, and the steps after", "1. Run this:\n   ```sh\n   make\n   ```\n2. Look\n3. Stop", "1. Run this:\n   ```sh\n   make test\n   ```\n2. Look\n3. Stop", "1. Run this now:\n   ```sh\n   make\n   ```\n2. Look\n3. Stop\n4. Go", "1. Run this now:\n   ```sh\n   make test\n   ```\n2. Look\n3. Stop\n4. Go"],
  ["steps set apart, one more by each", "1. a\n\n2. b", "1. a\n\n2. b\n\n3. mine", "1. a\n\n2. b\n\n3. theirs", "1. a\n\n2. b\n\n3. theirs\n\n4. mine"],
  ["one sets an item in, the other changes it", "- one\n- two words", "- one\n  - two words", "- one\n- two words more", "- one\n  - two words more"],
  ["one ends a list's item where it's in, the other adds words after", "1. a\n   - deep\n\nAfter", "1. a\n   - deep, mine\n\nAfter", "1. a\n   - deep\n\nAfter it", "1. a\n   - deep, mine\n\nAfter it"],
];
for (const [name, o, a, b, want] of CASES) {
  const m = mergeText(o, a, b);
  check(m.text.trim() === want && !m.clashes.length, name, { text: m.text, clashes: m.clashes });
}

/* ---------- the same words, changed twice ---------- */

{
  const was = "The launch\n\nIt ships on Monday, after the audit";
  const m = mergeText(was, was.replace("Monday", "Tuesday"), was.replace("Monday", "Friday"));
  const s = asSuggestion(m.clashes[0]);
  check(m.text.trim() === was.replace("Monday", "Friday") && m.clashes.length === 1, "the same word changed twice: what's there stays", m);
  check(s?.find === "Friday" && s.replace === "Tuesday" && m.text.slice(s.at).startsWith("Friday"), "…and the other is a suggestion of that word alone", s);
  check(m.met.length === 1 && m.met[0].startsWith("It ships on Friday"), "…and the paragraph is one that both changed", m.met);
  const list = "1. one\n2. two\n3. it ships Monday";
  const l = mergeText(list, list.replace("Monday", "Tuesday"), list.replace("Monday", "Friday"));
  const ls = asSuggestion(l.clashes[0]);
  check(l.text.slice(ls?.at).startsWith("Friday") && l.text.includes("3. it ships Friday"), "in a numbered list too, where the line starts another way", { l, ls });
  const gone = mergeText("It ships on Monday", "It ships on Monday morning", "It ships");
  check(gone.text.includes("morning") || gone.clashes.length, "words put in where the other took some out aren't lost", gone);
  const star = "* one\n  * it ships\n  on Monday";
  const st = mergeText(star, star.replace("Monday", "Tuesday"), star.replace("Monday", "Friday"));
  const ss = asSuggestion(st.clashes[0]);
  check(ss?.find === "Friday" && ss.replace === "Tuesday" && st.text.slice(ss.at).startsWith("Friday") && st.text.includes(st.met[0]), "an item whose words go on on the next line has them on one, for a suggestion to be put on", { st, ss });
  const code = "```js\nconst a = 1;\n```";
  const c = mergeText(code, code.replace("1", "2"), code.replace("1", "3"));
  check(c.text.trim() === code.replace("1", "3") && c.clashes.length === 1 && asSuggestion(c.clashes[0]) === null, "a line of code changed twice: kept, and no suggestion says it", c);
  const rewritten = mergeText("# Plan\n\nWe ship in May.\n\nCosts are low.", "# Plan\n\nLaunch is set for the second week of June, after the audit, if it passes.\n\nCosts are low.", "# Plan\n\nWe ship in early May.\n\nCosts are low.");
  check(rewritten.text.includes("We ship in early May.") && !/early set|early for/.test(rewritten.text), "a sentence one wrote again isn't mixed with a word the other put in it", rewritten);
  const agent = mergeText("# Plan\n\nWe ship in May.\n\nCosts are low.", "# The plan\n\nLaunch is set for the second week of June.\n\nCosts rose by ten percent.\n\nRisks: two.", "# Plan\n\nWe ship in May.\n\nCosts are low.\n\nAsk Ann first.");
  check(/Launch is set[\s\S]*Risks: two/.test(agent.text) && agent.text.includes("Ask Ann first.") && !agent.text.includes("We ship in May") && !agent.clashes.length, "a doc written again whole keeps the line someone added", agent);
  const bold = mergeText("one two three four five six", "one **two three four** five six", "one two **three four five** six");
  check(/one/.test(bold.text) && (bold.text.match(/\*\*/g) || []).length % 2 === 0, "bolds that cross leave no mark open", bold);
}

/* ---------- places that move with the text ---------- */

{
  const was = "Date: TBD\n\nCost: TBD\n\nOwner: TBD";
  check(movedNth(was, `Place: TBD\n\n${was}`, "TBD", 1) === 2, "a suggestion's words stay the ones they were, when the same are written above");
  check(movedNth(was, was.replace("Date: TBD\n\n", ""), "TBD", 1) === 0, "…and when some above are taken out");
  check(movedNth(was, was.replace("Cost: TBD", "Cost, in dollars: TBD"), "TBD", 1) === 1, "…and when their line is changed");
  check(movedNth(was, "Nothing", "TBD", 2) === 0, "…and it's the first when they're gone");
  check(movedOff("So far we know", "So far it works we know", 14) === 23, "the cursor goes along with the words before it");
  check(movedOff("So far", "So far it works", 6) === 6 && movedOff("It ships Monday", "It ships Friday", 2) === 2, "…and stays where what's before it is the same");
}

/* ---------- random changes of this repo's docs ---------- */

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const docs = ["design", "docs"]
  .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith(".md")).map((f) => tidy(fs.readFileSync(path.join(root, d, f), "utf8"))))
  .filter((t) => parseBlocks(t).length > 8);
let seed = Number(process.env.SEED) || 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const int = (n: number) => Math.floor(rnd() * n);
let uid = 0;
const prose = (k: string) => !/^(\||```|---|!\[|\{|<)/.test(k) && k.length > 20 && !k.includes("\n");
const toks = (s: string): string[] => s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];
// One change by one of them, each with a word of its own: words put in or changed, a block put in, taken out, split or moved.
function edit(ks: string[], i: number, kind: string): string[] {
  const out = [...ks];
  const w = `q${++uid}z`;
  const t = toks(out[i]);
  const gaps = t.map((x, j) => (x === " " ? j : -1)).filter((j) => j > 1);
  const at = gaps[int(gaps.length)];
  if (kind === "words" && at) t.splice(at, 0, ` ${w}`), (out[i] = t.join(""));
  else if (kind === "reword" && at && /\w/.test(t[at + 1] || "")) t.splice(at + 1, 1, w), (out[i] = t.join(""));
  else if (kind === "new") out.splice(i + 1, 0, `Put ${w} in here.`);
  else if (kind === "out") out.splice(i, 1);
  else if (kind === "split" && at && /^\w/.test(t[at + 1] || "")) out.splice(i, 1, t.slice(0, at).join(""), `${w} ${t.slice(at + 1).join("")}`);
  else if (kind === "move") out.splice(int(out.length - 1), 0, ...out.splice(i, 1));
  return out;
}
const KINDS = ["words", "words", "words", "reword", "reword", "new", "out", "split", "move"];
const RUNS = Number(process.env.RUNS) || 300;
const mdOf = (ks: string[]) => tidy(ks.join("\n\n"));
for (const [name, where] of [
  ["blocks apart", (ok: number[]) => [ok[int(ok.length)], ok[int(ok.length)]]],
  ["blocks next to each other", (ok: number[]) => ((i) => [i, i + 1])(ok[int(ok.length)])],
  ["one block", (ok: number[]) => ((i) => [i, i])(ok[int(ok.length)])],
] as const) {
  const lost: unknown[] = [];
  const twice: unknown[] = [];
  let clean = 0;
  let untidy = 0;
  for (let done = 0; done < RUNS; ) {
    const o = docs[int(docs.length)];
    const ks = keysOf(o);
    const ok = ks.map((k, i) => (prose(k) ? i : -1)).filter((i) => i >= 0);
    const [i, j] = where(ok);
    if (!ok.includes(i) || !ok.includes(j)) continue;
    const first = uid;
    const [ka, kb] = [KINDS[int(KINDS.length)], KINDS[int(KINDS.length)]];
    const a = mdOf(edit(ks, i, ka));
    const mid = uid;
    const b = mdOf(edit(ks, j, kb));
    if (a === o || b === o) continue;
    done++;
    const m = mergeText(o, a, b);
    if (!m.clashes.length) clean++;
    if (standardMd(m.text) !== m.text) untidy++;
    const all = m.text + m.clashes.map((c) => c.other).join(" ");
    for (let u = first + 1; u <= uid; u++) if ((u <= mid ? a : b).includes(`q${u}z`) && !all.includes(`q${u}z`)) lost.push({ ka, kb, w: `q${u}z` });
    const count = (s: string) => toks(s).filter((w) => /^\w{5,}$/.test(w)).reduce((c, k) => c.set(k, (c.get(k) || 0) + 1), new Map<string, number>());
    const [cm, co, ca, cb] = [m.text, o, a, b].map(count);
    const over = [...cm].find(([k, n]) => n > Math.max(co.get(k) || 0, ca.get(k) || 0, cb.get(k) || 0));
    if (over) twice.push({ ka, kb, over, at: ks[i] });
  }
  check(!lost.length, `${name}: in ${RUNS} random pairs of changes, no words lost`, lost.slice(0, 3));
  check(!twice.length, `…none there twice`, twice.slice(0, 3));
  check(!untidy, "…and it's markdown as every reader takes it", untidy);
  check(clean / RUNS > (name === "one block" ? 0.95 : 0.999), `…${((100 * clean) / RUNS).toFixed(1)}% with nothing kept beside`);
}
/* ---------- the same docs as they're written ---------- */

// Each block's lines with the blank ones over them: two far apart are changed, and all the rest has to stay as it was.
{
  const raw = ["design", "docs"].flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(root, d, f), "utf8")));
  const pieces = raw.map((t) => partsOf(t).map((p) => ({ over: p.gap!.map((l) => `${l}\n`).join(""), says: p.src!.join("\n") }))).filter((p) => p.length > 8);
  const all = (p: { over: string; says: string }[]) => `${p.map((x) => `${x.over}${x.says}`).join("\n")}\n`;
  check(raw.every((t) => standardMd(t) === t), "this repo's docs are already as every reader takes them");
  const other: unknown[] = [];
  for (let done = 0; done < RUNS; ) {
    const p = pieces[int(pieces.length)];
    const ok = p.map((x, i) => (prose(x.says) && !x.says.startsWith(" ") ? i : -1)).filter((i) => i >= 0);
    const [i, j] = [ok[int(ok.length)], ok[int(ok.length)]];
    if (i === undefined || j === undefined || Math.abs(i - j) < 2) continue;
    const one = (q: typeof p, at: number): typeof p => {
      const t = toks(q[at].says);
      const gaps = t.map((x, k) => (x === " " ? k : -1)).filter((k) => k > 3);
      if (!gaps.length) return q;
      t.splice(gaps[int(gaps.length)], 0, ` q${++uid}z`);
      const out = [...q];
      out[at] = { ...q[at], says: t.join("") };
      if (rnd() < 0.3) out.splice(at + 1, 0, { over: "\n", says: `Put q${++uid}z in here.` }, ...(q[at + 1] && !q[at + 1].over ? [{ ...q[at + 1], over: "\n" }] : []));
      if (out.length > q.length + 1) out.splice(at + 3, 1);
      return out;
    };
    const [first, last] = [Math.min(i, j), Math.max(i, j)];
    const a = one(p, last);
    if (a === p) continue;
    const was = [seed, uid];
    const b = one(p, first);
    if (b === p) continue;
    [seed, uid] = was;
    const want = all(one(a, first));
    done++;
    const m = mergeText(all(p), all(a), all(b));
    if (m.text !== want || m.clashes.length) {
      const [x, y] = [want.split("\n"), m.text.split("\n")];
      const k = x.findIndex((l, n) => l !== y[n]);
      other.push({ want: x.slice(Math.max(0, k - 1), k + 3), got: y.slice(Math.max(0, k - 1), k + 3) });
    }
  }
  check(!other.length, `as they're written: in ${RUNS} pairs of changes, all the rest is as it was`, [other.length, ...other.slice(0, 4)]);
}
{
  const ks = keysOf(docs.join("\n\n").slice(0, 200 * 1024));
  const big = mdOf(ks);
  const [p, q] = [edit(ks, ks.findIndex(prose), "words"), edit(ks, ks.findLastIndex(prose), "words")].map(mdOf);
  const t0 = performance.now();
  const m = mergeText(big, p, q);
  const ms = performance.now() - t0;
  check(m.text.length > big.length && ms < 2000, `a doc of 200 KB, changed at each end, in ${ms.toFixed(0)} ms`);
}
console.log(process.exitCode ? "\nSome failed" : "\nAll passed");
