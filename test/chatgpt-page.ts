#!/usr/bin/env node
// A page of ChatGPT's as a doc (plugin/cli/chatgpt-page.ts): each kind of block it has, its files, what was set in its
// figures, the pages inside it and what was said on it. All of it made up, in the shapes ChatGPT's connector answers in.
// Run: node test/chatgpt-page.ts

import { docOfPage, refsOf } from "../plugin/cli/chatgpt-page.ts";
import type { GptBlock, PageIn, PageOut, Ref } from "../plugin/cli/chatgpt-page.ts";
import { gptLink, gptPageOf } from "../plugin/shared/chatgpt.ts";
import { inlineHtml, joinBlocks, parseBlocks } from "../plugin/shared/notes-md.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more, null, 1)}` : ""}`);
  if (!cond) failures++;
};
const URL_ = "https://chatgpt.com/space/page_00000000000000000000000000000001";
const KID = "page_00000000000000000000000000000002";
const KID2 = "page_00000000000000000000000000000003";
const PNG: Ref = { buf: Buffer.from([0x89, 0x50, 0x4e, 0x47]), type: "image/png" };
const html = (s: string): Ref => ({ buf: Buffer.from(s), type: "text/html" });
const text = (s: string, type: string): Ref => ({ buf: Buffer.from(s), type });
const page = (blocks: (string | Partial<GptBlock>)[], more: Partial<PageIn> = {}): PageOut =>
  docOfPage({ id: "page_1", title: "T", url: URL_, refs: new Map(), threads: [], coming: new Map(), inside: [], ...more, blocks: blocks.map((b, i) => ({ id: `b${i}`, kind: "markdown", metadata: {}, markdown: "", ...(typeof b === "string" ? { markdown: b } : b) })) });
const of = (...blocks: (string | Partial<GptBlock>)[]) => page(blocks).text.trimEnd();
const is = (got: string, want: string, label: string) => check(got === want, label, `${got}\n---\n${want}`);

/* ---------- words ---------- */

is(of("# One", "#### Four", "Some **bold**, *italic*, ~~gone~~, `a_b*c` and <u>under</u>.", "", "---", "> said\n> twice"), "# One\n\n#### Four\n\nSome **bold**, *italic*, ~~gone~~, `a_b*c` and <u>under</u>.\n\n---\n\n> said  \n> twice", "headings, marks, a line and a quote come as they are, an empty block goes");
is(of("1. One", "2. Two", "- [ ] To do", "- [x] Done"), "1. One\n2. Two\n- [ ] To do\n- [x] Done", "a list of a block an item is one list");
is(of("1. One\n   - Under\n     - Deeper\n2. Two", "- a\n    - by four\n- b"), "1. One\n   - Under\n     - Deeper\n2. Two\n- a\n  - by four\n- b", "a list in a list is as deep as it was, however far it's set in");
is(of("A price of \\$5, snake\\_case\\_name, 5 \\* 3, a\\.b, \\[not a link\\] and a\\:b"), "A price of $5, snake_case_name, 5 * 3, a.b, [not a link] and a:b", "backslashes before plain characters go");
check((() => { const h = inlineHtml(parseBlocks(of("2 \\* 3 \\* 4 and \\_so\\_"))[0].md); return !/<i>|\\/.test(h) && /2 ∗ 3 ∗ 4/.test(h); })(), "two stars that are only stars don't make words italic", of("2 \\* 3 \\* 4"));
check(parseBlocks(of("\\# not a heading"))[0].t === "p" && parseBlocks(of("1\\. not a list"))[0].t === "p" && parseBlocks(of("\\- nor this"))[0].t === "p", "nor does a line that starts with a plain # or 1. become something");
is(of("Fish &amp; chips &lt; 5&nbsp;euro"), "Fish & chips < 5 euro", "and characters by their names are themselves");
is(of("See [the plan][1] and [notes][].", "[1]: https://example.com/plan\n[notes]: https://example.com/n"), "See [the plan](https://example.com/plan) and [notes](https://example.com/n).", "links by name have their addresses");
is(of("[a (b)](https://example.com/x_(y)) and [@Maya Chen](person:user-1?page_id=p#u) with [Plan](codex://threads/1)"), "[a (b)](https://example.com/x_%28y%29) and Maya Chen with Plan", "a link with brackets in it works, and a person or a chat is their name");
is(of("![Alt](https://example.com/a.png)"), "[Alt](https://example.com/a.png)", "a picture on the web, which ChatGPT doesn't show, is a link");

/* ---------- its own blocks ---------- */

is(of("> [!CALLOUT] ⚠️\n>\n> **Decision needed:** who owns it.\n>\n> - Maya prepares\n> - [x] Told them"), "> ⚠️ **Decision needed:** who owns it.  \n> • Maya prepares  \n> ✓ Told them", "a callout keeps its icon and its lines");
check(parseBlocks(of("> \\[!CALLOUT\\]\n>\n> No icon")).map((b) => [b.t, b.emoji, b.md].join()).join() === "callout,💡,No icon", "one with no icon has ours");
is(of("```codex-prompt\nCheck the prices again\n```", "```math\nA = \\pi r^2\n```", "```mermaid\ngraph TD; A-->B\n```", "```ts\nconst a = \"[x](project-file:file_1)\";\n```"), "```ask\nCheck the prices again\n```\n\n```math\nA = \\pi r^2\n```\n\n```mermaid\ngraph TD; A-->B\n```\n\n```ts\nconst a = \"[x](project-file:file_1)\";\n```", "a prompt has an Ask button, a formula and a diagram are drawn, and code is left alone");
check((() => { const b = parseBlocks(of("````md\n```js\nx\n```\n````")); return b.length === 1 && b[0].md === "```js\nx\n```"; })(), "code with a fence in it stays in one block", of("````md\n```js\nx\n```\n````"));
const t = parseBlocks(of({ markdown: "| Area | Say |\n| :- | -: |\n| A \\| B | <p>Keep it.</p><ul><li data-checked=\"false\">One</li><li data-checked=\"true\">Two &#42;</li></ul> |", metadata: { layout: "flexible", tableWidths: [[180, null]] } }))[0];
check(t.t === "table" && t.rows?.[1][0] === "A | B" && t.rows?.[1][1].split("\n").join(";") === "Keep it.;- [ ] One;- [x] Two *" && t.widths?.join() === "180,0" && t.align?.join() === "left,right", "a table keeps its widths, its sides, its bars and the lists in its cells", t);

const told = page([{ kind: "agent_instructions", markdown: "Keep it short." }, "Hi", { markdown: "todo: look again", metadata: { stream_kind: "scratch" } }]);
check(told.guide === "Keep it short." && told.text === "Hi\n" && told.notes.length === 1, "what it tells its agent is the doc's instructions, and ChatGPT's own notes are left out, and said", told);

/* ---------- its files ---------- */

const blocks: Partial<GptBlock>[] = [
  { id: "fig", kind: "markdown", markdown: "![Savings](visualize:file_abc)", metadata: { visualization: { file_id: "file_abc", width: 400, alignment: "center" }, visualization_state: { file_id: "file_abc", state: { years: 12 } } } },
  { id: "old", kind: "markdown", markdown: "![Old](visualize:file_new)", metadata: { visualization_state: { file_id: "file_before", state: { a: 1 } } } },
  { id: "pic", kind: "markdown", markdown: "![The harbour](library-file:fde1_a-b#display=full)", metadata: { image: { file_id: "x", width: 320.4, height: 200, alignment: "right", crop: { top: 0.1, bottom: 0 } } } },
  { id: "in", kind: "markdown", markdown: "Words ![small](project-file:file_2) and [the list](project-file:file_3) after" },
  { id: "csv", kind: "markdown", markdown: '![](file\\:project-file\\:file_3 "list.csv")' },
  { id: "vid", kind: "markdown", markdown: '![](video:library-file:fde1_v "Demo.mp4")' },
  { id: "pdf", kind: "markdown", markdown: '![](file:library-file:fde1_p "Q3.pdf")' },
];
const refs = new Map<string, Ref>([["visualize:file_abc", html("<p>a</p>")], ["visualize:file_new", html("<p>b</p>")], ["library-file:fde1_a-b", PNG], ["project-file:file_2", PNG], ["project-file:file_3", text("a,b", "text/csv")], ["library-file:fde1_v", { why: "unsupported" }], ["library-file:fde1_p", { buf: Buffer.from("words"), type: "text/plain", extracted: true }]]);
check(refsOf(blocks as GptBlock[]).join() === [...refs.keys()].join(), "the files it names are found, each once, whatever way they're put in", refsOf(blocks as GptBlock[]));
const f = page(blocks, { refs });
is(f.text.trimEnd(), `![Savings](files/savings.html){width=400 align=center}\n\n![Old](files/old.html)\n\n![The harbour](files/the-harbour.png){width=320 align=right}\n\nWords and [the list](files/the-list.csv) after\n\n![small](files/small.png)\n\n[list.csv](files/the-list.csv)\n\n[Demo.mp4](${URL_}) (a video on ChatGPT)\n\n[Q3.pdf](${URL_}) (a file on ChatGPT)`, "figures, pictures and files are the doc's own, and what ChatGPT doesn't hand over is a link back");
check(Object.keys(f.files).length === 5 && f.states["savings.html"] && !f.states["old.html"], "what was set in a figure comes with it, but not what was set in another file", [Object.keys(f.files), f.states]);
check(f.notes.length === 2 && /cropped/.test(f.notes[0]) && /Demo\.mp4.*Q3\.pdf.*left in ChatGPT/.test(f.notes[1]), "and it says what didn't come", f.notes);
check(joinBlocks(parseBlocks(f.text)) === f.text, "it's a doc as ours are: read and written again, it's the same");

/* ---------- pages inside it ---------- */

const inside = page([`Before [](${URL_.replace(/page_.*/, KID)}) after`, "[Elsewhere](https://chatgpt.com/space/page_ffffffffffffffffffffffffffffffff)"], { coming: new Map([[KID, "Prices [2026]"], [KID2, "Dates"]]), inside: [KID, KID2] });
is(inside.text.trimEnd(), `Before [Prices 2026](#/chatgpt/${KID}) after\n\n[Elsewhere](https://chatgpt.com/space/page_ffffffffffffffffffffffffffffffff)\n\n[Dates](#/chatgpt/${KID2})`, "a page inside it that comes too is linked to here, one its words don't name at its end, any other on ChatGPT");

/* ---------- what was said ---------- */

const said = page(["# Costs", "We pay **ten** a month.", "Last"], {
  threads: [
    { id: "t2", state: "resolved", createdAt: "2026-12-02", target: { kind: "block", blockId: "b0" }, messages: [{ id: "m", author: { displayName: "Ben" }, body: "Rename it", createdAt: "2026-12-02" }] },
    { id: "t1", state: "open", createdAt: "2026-12-01", target: { kind: "selection" }, selectionContext: { status: "attached", text: "pay **ten**", start: { blockId: "b1", offsetUtf16: 3 } }, messages: [{ id: "b", authorType: "agent", author: { displayName: "x" }, body: "Yes, [it is](https://example.com)", createdAt: "2026-12-01T02" }, { id: "a", author: { displayName: "Maya" }, body: "[@ChatGPT](codex://x) is it?", createdAt: "2026-12-01T01" }, { id: "c", author: { displayName: "Maya" }, body: "", createdAt: "2026-12-01T03" }] },
    { id: "t3", state: "open", createdAt: "2026-12-03", target: { kind: "block", blockId: "gone" }, messages: [{ id: "m", author: { displayName: "Ben" }, body: "x", createdAt: "2026-12-03", deletedAt: "2026-12-04" }] },
  ],
}).comments;
check(said.length === 2 && said[0].quote === "pay ten" && said[0].msgs.map((m) => `${m.name}: ${m.text}`).join(" | ") === "Maya: ChatGPT is it? | ChatGPT: Yes, [it is](https://example.com)" && said[1].quote === "Costs" && said[1].resolved, "comments come on the words they were on, oldest first, by whoever said each, and one that's resolved is", said);

/* ---------- links ---------- */

check(gptPageOf(`${URL_}?x=1`) && gptPageOf("/space/page_0123456789abcdef0123") && !gptPageOf("https://evil.example/space/page_0123456789abcdef0123") && !gptPageOf("https://chatgpt.com/c/123"), "a page's link is told from any other");
check(gptLink(`${URL_}?a=b`) === URL_ && gptLink("https://my-site.maya.chatgpt.site/") === "https://my-site.maya.chatgpt.site" && !gptLink("https://chatgpt.site.evil.example/") && !gptLink("javascript:alert(1)"), "and what something may say it came from is a page's link or a site's");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
