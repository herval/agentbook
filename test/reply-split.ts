#!/usr/bin/env node
// Where a reply folds (web/components/thread/reply-split.ts): at its agent's `---`, or only when it's long, and then
// never what shows leans on (a list a colon leads into stays with it, a list or code block stays whole).
// Run: node test/reply-split.ts

import { FOLD_AT, foldLabel, splitReply, wordsIn } from "../web/components/thread/reply-split.ts";

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const para = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ") + ".";

// ---------- short replies never fold ----------
check(splitReply("") === null && splitReply("Done, it's on main.") === null, "an empty or short reply doesn't fold");
const visual = [para(40), para(50), para(45)].join("\n\n");
check(wordsIn(visual) > 120 && wordsIn(visual) <= FOLD_AT && splitReply(visual) === null, "a reply of 120 to 220 words, most of them, shows whole");
const chart = "```mermaid\nsequenceDiagram\n" + Array.from({ length: 40 }, (_, k) => `  A${k}->>B${k}: step ${k} of the refund`).join("\n") + "\n```";
check(splitReply(`${"word ".repeat(180)}\n\n${chart}\n\nThat's all.`) === null && wordsIn(chart) === 0, "a ```mermaid block's source isn't counted as words, so a reply of 180 words and a diagram shows whole");

// ---------- its agent's line ----------
const marked = `${para(30)}\n\n---\n\n**Evidence:** ${para(20)}\n\n**Paths:** ${para(10)}`;
const m = splitReply(marked);
check(m?.lead === para(30) && m.more.startsWith("**Evidence:**") && !m.more.includes("---"), "a short reply folds at its agent's `---`, which goes");
check(m?.topics.join("|") === "Evidence|Paths" && foldLabel(m!) === `More on Evidence, Paths · ${m!.words} words`, "and its button names what's under it, by its bold labels");
check(splitReply(`Title\n---\n\n${para(30)}`) === null, "`---` right under a line underlines it: not its agent's line");
check(splitReply(`${para(30)}\n\n---`) === null && splitReply(`---\n\n${para(30)}`) === null, "a line with nothing under it, or nothing over it, folds nothing");
const two = splitReply(`${para(10)}\n\n***\n\n${para(10)}\n\n---\n\n${para(10)}`);
check(two?.lead === para(10) && two.more.includes("---"), "it folds at the first; a later one stays, a rule in what's folded");
const inCode = `${para(30)}\n\n\`\`\`yaml\na: 1\n\n---\nb: 2\n\`\`\`\n\n${para(10)}`;
check(splitReply(inCode) === null, "a `---` in a code block isn't one");

// ---------- long ones ----------
const long = [para(60), para(60), para(60), para(60), para(60)].join("\n\n");
const l = splitReply(long);
check(!!l && wordsIn(l.lead) >= 150 && l.lead.split("\n\n").length === 3 && foldLabel(l) === `The rest, ${l.words} words`, "past 220 words it shows at least 150, whole paragraphs, and says how much is left");
const colon = [para(80), `${para(80)} There are three options:`, "- one " + para(30), "- two " + para(30), "- three " + para(30), para(70)].join("\n\n");
const c = splitReply(colon);
check(!!c && c.lead.endsWith(`- three ${para(30)}`) && c.more === para(70), "a list a colon leads into shows with it, its items whole even with blank lines between them");
const code = [para(146), "```ts\nconst a = 1;\n\nconst b = 2;\n```", para(100)].join("\n\n");
const k = splitReply(code);
check(!!k && k.lead.endsWith("```") && k.more === para(100), "a code block isn't cut in two");
check(splitReply([para(200), para(40)].join("\n\n")) === null, "it doesn't fold for less than 60 words");
check(splitReply([para(150), para(80)].join("\n\n"))?.more === para(80), "and does for more");
const heads = [para(160), `## Quota\n\n${para(40)}`, `- **Unknown \`titles\`:** ${para(30)}`].join("\n\n");
check(splitReply(heads)?.topics.join("|") === "Quota|Unknown titles", "headings and bold labels name what's folded, without their marks");

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nAll passed.");
