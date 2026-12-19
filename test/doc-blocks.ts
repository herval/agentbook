#!/usr/bin/env node
// What a doc holds besides lines of words (plugin/shared/notes-md.ts, web/components/notes/): formulas, diagrams, files,
// videos and sounds, lists and code in a table's cells, a question with a button, words set in the middle; its font and
// width, and the instructions agents keep it by. On its own (markdown into blocks and back), then in a real browser.
// Run: node test/doc-blocks.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import noteRead from "../plugin/cli/tools/note-read.ts";
import noteWrite from "../plugin/cli/tools/note-write.ts";
import { cellHtml, inlineHtml, inlineMd, joinBlocks, parseBlocks, plainMd, plainText } from "../plugin/shared/notes-md.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

/* ---------- on its own ---------- */

const round = (md: string) => joinBlocks(parseBlocks(md)).trimEnd();
const kinds = (md: string) => parseBlocks(md).map((b) => b.t + (b.lang ? `:${b.lang}` : "")).join();

check(kinds("$$\na^2\n+b\n$$\n\n$$c^2$$\n\n```math\nd\n```\n\n```mermaid\ngraph TD; a-->b\n```") === "code:math,code:math,code:math,code:mermaid" && parseBlocks("$$\na^2\n+b\n$$")[0].md === "a^2\n+b" && round("$$c^2$$") === "```math\nc^2\n```", "a formula between $$ is one, kept as a ```math block");
check(kinds("$$\nnever closed") === "p" && kinds("costs $$ a lot") === "p", "$$ that isn't one is words");
const tex = (s: string) => [...inlineHtml(s).matchAll(/data-tex="([^"]*)"/g)].map((m) => m[1]).join("|");
check(tex("so $x^2 + y$ and ($\\alpha$), `$no$`") === "x^2 + y|\\alpha" && tex("from $5 to $10, $5-$10, US$5 a$b$c, $ 5 $") === "" && tex("\\$5 and 6$") === "", "TeX in a line is between $ signs, and a price isn't", tex("from $5 to $10, $5-$10, US$5 a$b$c, $ 5 $"));
check(round("[Report.pdf](files/report.pdf)") === "[Report.pdf](files/report.pdf)" && kinds("[Report.pdf](files/report.pdf)\n\nSee [it](files/report.pdf) here\n\n[x](../etc)") === "file,p,p", "a file of the doc's alone on its line is one to open");
check(round("```codex-prompt\nCompare the options.\n```") === "```ask\nCompare the options.\n```" && parseBlocks("```ask\nA\nB\n```")[0].md === "A\nB", "a question for an agent, ChatGPT's too");
const centred = "# Title\n{: align=center}\n\nOne line\n{: align=right}\n\n> Said\n{: align=center}\n\n- item\n{: align=center}";
const b = parseBlocks(centred);
check(b[0].at === "center" && b[1].at === "right" && b[2].at === "center" && b[1].md === "One line" && b[3].t === "ul" && !b[3].at, "words are set in the middle or on the right by the line under them", JSON.stringify(b));
check(round("# Title\n{: align=center}\n\nOne\n{: align=right}") === "# Title\n{: align=center}\n\nOne\n{: align=right}", "and it's written back so");

const table = '| Area | Acceptance |\n| --- | --- |\n| Recovery | <p>Preserve the draft.</p><ul><li data-checked="false">Reconnect</li><li data-checked="true">Reopen <b>cached</b> notes</li></ul> |\n| Code | <pre><code class="language-text">status: &#42;ready&#42;<br>a &#124; b</code></pre> |\n| Deep | <ol><li>One<ul><li>Under</li></ul></li><li><p>Two</p></li></ol> |';
const rows = parseBlocks(table)[0].rows!;
check(rows[1][1] === "Preserve the draft.\n- [ ] Reconnect\n- [x] Reopen <b>cached</b> notes" && rows[2][1] === "```text\nstatus: *ready*\na | b\n```" && rows[3][1] === "1. One\n  - Under\n1. Two", "ChatGPT's lists, to-dos and code in a cell are read as lines of it", JSON.stringify(rows));
check(JSON.stringify(parseBlocks(round(table))[0].rows) === JSON.stringify(rows) && round(table).includes("status: *ready*<br>a \\| b"), "and kept as markdown, a cell's lines apart by <br>", round(table));
const cell = cellHtml("Keep:\n- [ ] one\n- [x] two\n1. a\n1. b\n  - c\n```js\nx < 1\n```");
check((cell.match(/cl--todo/g) || []).length === 2 && /data-n="2\."/.test(cell) && /--depth:1/.test(cell) && /<pre class="cl-code" data-lang="js" spellcheck="false">x &lt; 1<\/pre>/.test(cell) && cellHtml("just **words**") === "just <b>words</b>", "each drawn as what it is", cell);

// Read back from the editor's elements, as a browser has them.
const el = (tagName: string, dataset: Record<string, string>, ...kids: (object | string)[]) => ({ nodeType: 1, nodeValue: null, tagName, dataset, classList: { contains: (c: string) => c === "cl" && tagName === "DIV" }, getAttribute: (k: string) => dataset[`@${k}`] ?? null, get textContent(): string { return kids.map((k) => (typeof k === "string" ? k : (k as { textContent: string }).textContent)).join(""); }, childNodes: kids.map((k) => (typeof k === "string" ? { nodeType: 3, nodeValue: k, textContent: k, childNodes: [] } : k)) });
const read = (...kids: (object | string)[]) => inlineMd(el("DIV", {}, ...kids) as never);
check(read(el("DIV", {}, "Keep:"), el("DIV", { l: "- [ ] " }, "one"), el("DIV", { l: "  - " }, "two", el("BR", {})), el("PRE", { lang: "js" }, "x\ny\n")) === "Keep:\n- [ ] one\n  - two\n```js\nx\ny\n```", "and read back the same", JSON.stringify(read(el("DIV", {}, "Keep:"), el("DIV", { l: "- [ ] " }, "one"), el("DIV", { l: "  - " }, "two", el("BR", {})), el("PRE", { lang: "js" }, "x\ny\n"))));
check(read("so ", el("SPAN", { x: "$x^2$", tex: "x^2" }, "drawn"), " see ", el("A", { h: "files/r.pdf", "@href": "/api/notes/n/files/r.pdf" }, "it")) === "so $x^2$ see [it](files/r.pdf)", "a formula and a file's link come back as they're written");
check(inlineHtml("[it](files/r.pdf)", { file: (h) => `/at/${h}` }) === '<a href="/at/files/r.pdf" data-h="files/r.pdf">it</a>' && inlineHtml("[x](javascript:alert(1))").includes("[x]"), "a file's link goes to it, and no script's does");

const shared = plainMd("Hi $x$\n{: align=center}\n\n```ask\nWhat next?\n```\n\n[R.pdf](files/r.pdf)\n\n```math\na\n```");
check(shared === "Hi $x$\n\n> What next?\n\n*(R.pdf: in the doc)*\n\n```math\na\n```", "someone on an older agentbook reads its words", shared);
check(plainText("Area $\\pi r^2$ is\n\n[R.pdf](files/r.pdf)\n\n```ask\nWhy?\n```") === "Area \\pi r^2 is\nR.pdf\nWhy?", "and search has them", plainText("Area $\\pi r^2$ is\n\n[R.pdf](files/r.pdf)\n\n```ask\nWhy?\n```"));

/* ---------- in a browser ---------- */

const t = await start("doc-blocks", 7690, 25);
const { req, cookie } = t;
try {
  // Half a minute of quiet, to play from its middle.
  const quiet = Buffer.alloc(44 + 240_000, 128);
  quiet.write("RIFF", 0);
  quiet.writeUInt32LE(36 + 240_000, 4);
  quiet.write("WAVEfmt ", 8);
  quiet.writeUInt32LE(16, 16);
  quiet.writeUInt16LE(1, 20);
  quiet.writeUInt16LE(1, 22);
  quiet.writeUInt32LE(8000, 24);
  quiet.writeUInt32LE(8000, 28);
  quiet.writeUInt16LE(1, 32);
  quiet.writeUInt16LE(8, 34);
  quiet.write("data", 36);
  quiet.writeUInt32LE(240_000, 40);
  fs.writeFileSync(path.join(t.project, "quiet.wav"), quiet);
  fs.writeFileSync(path.join(t.project, "report.pdf"), "%PDF-1.4\n% a report\n");
  fs.writeFileSync(path.join(t.project, "page.htm"), "<p>Hi</p>");
  fs.writeFileSync(path.join(t.project, "store.ts"), "export {};");
  const disk = { read: async (p: string) => fs.readFileSync(p), stat: async (p: string) => (fs.existsSync(p) ? { size: fs.statSync(p).size } : null) };
  const ctx = { call: async (m: string, p: string, body: object) => {
    const r = await req(m, `/api/procs/box-1${p}`, { body });
    if (r.status >= 400) throw new Error(r.error);
    return r;
  }, disk, where: t.project } as never;
  const run = async (tool: typeof noteWrite, args: object) => ((await tool.run(args as never, ctx)) as { content: { text: string }[] }).content[0].text;
  const text = `# Plan
{: align=center}

The area is $\\pi r^2$, and it costs $5.

$$
\\int_0^1 x^2\\,dx = \\frac{1}{3}
$$

\`\`\`mermaid
flowchart LR
  A[Draft] --> B[Ship]
\`\`\`

| Step | Check |
| --- | --- |
| One | Do:<br>- [ ] first<br>- [x] second<br>and $x_1$ |

[The report](report.pdf)

See [the store](store.ts) too.

![How it sounds](quiet.wav)

\`\`\`ask
Check the prices again.
\`\`\`

The end.
`;
  const wrote = await run(noteWrite, { title: "Blocks", text, font: "serif", width: "wide", instructions: "Prices come from the sheet. Leave the plan's name alone." });
  const id = /doc "([\w-]+)"/.exec(wrote)![1];
  check(/with 2 files/.test(wrote), "an agent's file and sound go up with its doc, and code it names in a line doesn't", wrote);
  const doc = async () => (await req("GET", `/api/notes/${id}`, { cookie })) as { text: string; look?: object; guide?: string; files?: Record<string, { type: string; size: number }> };
  const made = await doc();
  check(made.text.includes("[The report](files/report.pdf)") && made.text.includes("[the store](store.ts)") && JSON.stringify(made.look) === '{"font":"serif","width":"wide"}' && /Prices come/.test(made.guide || ""), "they're named where they're kept, with its look and its instructions", JSON.stringify([made.look, made.guide, made.text.slice(300)]));
  check(/How its people want it kept:\nPrices come from the sheet/.test(await run(noteRead as never, { note: id })), "an agent that reads it is told how it's kept");

  // How each is served.
  const get = (name: string, headers: object = {}) => fetch(`${t.URL}/api/notes/${id}/files/${name}`, { headers: { cookie, ...headers } });
  const piece = await get("quiet.wav", { range: "bytes=100-199" });
  check(piece.status === 206 && piece.headers.get("content-range") === `bytes 100-199/${quiet.length}` && (await piece.arrayBuffer()).byteLength === 100 && /^audio\//.test(piece.headers.get("content-type") || ""), "a sound is served by the piece, to play from anywhere", `${piece.status} ${piece.headers.get("content-range")}`);
  check((await get("quiet.wav", { range: "bytes=999999999-" })).status === 416, "and a piece past its end isn't there");
  const pdf = await get("report.pdf");
  check(/^attachment/.test(pdf.headers.get("content-disposition") || "") && pdf.headers.get("content-type") === "application/octet-stream", "a file is only ever saved", `${pdf.headers.get("content-type")} ${pdf.headers.get("content-disposition")}`);
  const up = (name: string, body: Uint8Array) => req("POST", `/api/notes/${id}/files?name=${encodeURIComponent(name)}`, { cookie, body });
  const svgish = (await up("x.png", Buffer.from("<script>1</script>"))) as { status: number; error?: string };
  check(svgish.status === 400 && /isn't a picture/.test(svgish.error || ""), "what's named a picture has to be one", JSON.stringify(svgish));

  // Drawn.
  const tab = await t.openTab();
  await tab.go(`#/notes/${id}`);
  check(!!(await until(() => tab.js(`!!document.querySelector(".blk--drawn .vz-tex math") && !!document.querySelector(".blk--drawn svg") && document.querySelectorAll(".tex math").length === 2`))), "its formulas and its diagram are drawn, in a line and in a cell too", await tab.js(`[...document.querySelectorAll(".blk--drawn, .tex")].map((e) => e.outerHTML.slice(0, 300)).join("\\n")`));
  check((await tab.js(`document.querySelector(".blk--p").textContent.includes("costs $5") && [...document.querySelectorAll(".blk--drawn .bt")].every((e) => getComputedStyle(e).display === "none")`)) === true, "with their source folded, and a price left alone");
  check((await tab.js(`JSON.stringify([getComputedStyle(document.querySelector(".blk--h1")).textAlign, /Iowan|Charter|Georgia/.test(getComputedStyle(document.querySelector(".doc-b")).fontFamily)])`)) === '["center",true]', "its title is in the middle, and its words in a serif");
  check((await tab.js(`document.querySelector(".nb-file[download]")?.textContent`))?.includes("PDFThe report") === true, "its file is there to save", await tab.js(`document.querySelector(".nb-file")?.outerHTML`));
  const played = await tab.js(`(async () => { const a = document.querySelector(".nb-img audio"); a.muted = true; if (!(a.duration > 0)) await new Promise((r) => a.addEventListener("loadedmetadata", r, { once: true })); a.currentTime = 20; await new Promise((r) => a.addEventListener("seeked", r, { once: true })); return JSON.stringify([Math.round(a.duration), Math.round(a.currentTime)]); })()`);
  check(played === "[30,20]", "its sound plays from where you pick", String(played));
  await sleep(900);
  await tab.shot("doc-blocks");

  const kept = async (re: RegExp) => !!(await until(async () => re.test((await doc()).text), 6000));
  // A to-do in a cell, ticked at its box.
  await tab.js(`document.querySelector(".cl--todo").scrollIntoView({ block: "center" })`);
  const box = JSON.parse(await tab.js(`(() => { const r = document.querySelector(".cl--todo").getBoundingClientRect(); return JSON.stringify([r.x + 7, r.y + 11]); })()`));
  await tab.clickAt(box[0], box[1]);
  check(await kept(/- \[x\] first<br>- \[x\] second<br>and \$x_1\$/), "a to-do in a cell is ticked at its box, and the rest of the cell stays", (await doc()).text.split("\n").find((l) => /first/.test(l)));

  // A formula's source, opened and changed.
  await tab.click(".blk--drawn .vz-tex");
  check((await until(() => tab.js(`document.activeElement?.closest(".blk--drawn.is-editing") ? document.activeElement.textContent : null`), 3000)) === "\\int_0^1 x^2\\,dx = \\frac{1}{3}", "a click on a formula opens its TeX");
  await tab.type(" + y");
  check(!!(await until(() => tab.js(`/y/.test(document.querySelector(".blk--drawn .vz-tex math")?.textContent.split("3").pop() || "")`), 4000)), "what's drawn follows as it's typed", await tab.js(`document.querySelector(".blk--drawn .vz-tex")?.textContent`));
  check(await kept(/\\frac\{1\}\{3\} \+ y/), "and it's kept");
  await tab.type(" + \\\\frac{");
  check(!!(await until(() => tab.js(`!!document.querySelector(".blk--drawn .vz-tex--err")`), 4000)), "one that can't be read says so");
  for (let i = 0; i < 9; i++) await tab.key("Backspace");
  await until(() => tab.js(`!document.querySelector(".vz-tex--err")`), 4000);

  // One typed in a line, and changed in its box.
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "The end."); b.focus(); getSelection().selectAllChildren(b); getSelection().collapseToEnd(); })()`);
  await tab.type(" So $e=mc^2$");
  check(!!(await until(() => tab.js(`!!document.querySelector('.tex[data-tex="e=mc^2"] math')`), 4000)), "TeX typed between $ signs is drawn as you close it", await tab.js(`[...document.querySelectorAll(".bt")].pop().innerHTML`));
  await tab.type("is it.");
  check(await kept(/The end\. So \$e=mc\^2\$\s?is it\./), "and you go on typing after it", (await doc()).text.slice(-80));
  await tab.click('.tex[data-tex="e=mc^2"]');
  await until(() => tab.js(`!!document.querySelector(".nb-texinput")`), 3000);
  await tab.type("E=mc^3");
  await tab.key("Enter");
  check(await kept(/So \$E=mc\^3\$/), "a click on it changes it in a box", (await doc()).text.slice(-80));

  // A line added elsewhere leaves what's drawn as it was.
  await tab.js(`(() => { window.was = [...document.querySelectorAll("[data-nb-drawn] svg")].pop(); const b = document.querySelector(".blk--p .bt"); b.focus(); getSelection().selectAllChildren(b); getSelection().collapseToEnd(); })()`);
  await tab.key("Enter");
  await tab.type("One more.");
  check(await kept(/costs \$5\.\n\nOne more\./) && (await tab.js(`window.was.isConnected && document.querySelectorAll(".blk--drawn .vz-tex math").length === 1`)) === true, "a line added above a diagram doesn't draw it again");

  // A list typed in a cell.
  await tab.js(`(() => { const c = document.querySelectorAll(".tc")[2]; c.focus(); getSelection().selectAllChildren(c); })()`);
  await tab.type("- a");
  await tab.js(`document.activeElement.blur()`);
  check(!!(await until(() => tab.js(`document.querySelectorAll(".tc")[2].querySelector('.cl--ul')?.textContent === "a"`), 3000)), "a list typed in a cell is drawn as one when you leave it", await tab.js(`document.querySelectorAll(".tc")[2].innerHTML`));

  // Its question, asked.
  await tab.click("[data-nb-q]");
  const asked = await until(() => tab.js(`(() => { const b = document.querySelector("[data-nbox]"); return b && /Check the prices again/.test(b.textContent) ? b.innerHTML : null; })()`), 4000);
  check(/data-to-agent=/.test(String(asked)), "Ask puts its question in a comment, an agent named, for you to send", String(asked));

  // A file put in by hand.
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent.startsWith("See")); const d = new DataTransfer(); d.items.add(new File(["a,b\\n1,2\\n"], "Numbers of May.csv", { type: "text/csv" })); const r = b.getBoundingClientRect(); b.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: d, clientX: r.x + 5, clientY: r.y + 5 })); })()`);
  check(await kept(/\[Numbers of May\.csv\]\(files\/[\w.-]+\.csv\)/), "a file dropped in is kept in the doc, by its name", (await doc()).text.slice(-400));

  // How it looks, from its head.
  await tab.click(".nh-aa");
  await tab.click('.nt-look [aria-label="Font"] button:nth-child(3)');
  await tab.click('.nt-look [aria-label="Page width"] button:nth-child(1)');
  check(!!(await until(async () => JSON.stringify((await doc()).look) === '{"font":"mono"}' && (await tab.js(`document.querySelector(".note-card").dataset.font === "mono" && !document.querySelector(".note-shell").dataset.width`)), 5000)), "its font and width are set from its head", JSON.stringify((await doc()).look));
  await tab.click(".nh-aa");

  // How agents keep it, at its foot.
  check(/Prices come from the sheet/.test((await tab.js(`document.querySelector(".nt-guide")?.textContent`)) || ""), "its instructions show at its foot");
  await tab.click(".nt-keep-h .btn");
  await until(() => tab.js(`document.activeElement?.matches(".nt-keep textarea")`), 3000);
  await tab.type(" Keep it to a page.");
  await tab.click('.nt-keep-form [type="submit"]');
  check(!!(await until(async () => /Keep it to a page\.$/.test((await doc()).guide || ""), 5000)), "and are changed there", (await doc()).guide);
  await sleep(300);
  await tab.shot("doc-keep");
  await tab.click(".nt-keep-h .btn:last-child");
  check(!!(await until(() => tab.js(`document.querySelector(".rtf")?.textContent.includes("Blocks") && document.querySelector(".rtf input[name=name]")?.value`), 5000)), "Keep it up to date opens a new routine linked to it", await tab.js(`document.querySelector(".rtf")?.textContent`));
  const routine = (await req("POST", "/api/routines", { cookie, body: { name: "Keep Blocks", prompt: "Bring it up to date.", schedule: "0 9 * * *", agent: "claude", links: [{ kind: "note", id }] } })) as { status: number; error?: string; links?: object[]; id: string };
  check(routine.status === 200, "a routine keeps a doc", routine.error);
  const not = (await req("POST", "/api/routines", { cookie, body: { name: "No", prompt: "x", schedule: "0 9 * * *", agent: "claude", links: [{ kind: "note", id: "nope" }] } })) as { status: number; error?: string };
  check(not.status === 404, "and only one that's there", not.error);
  await tab.js(`document.querySelector(".rtf-foot .btn--line")?.click()`);
  await tab.go(`#/notes/${id}`);
  check(!!(await until(() => tab.js(`/Keep Blocks/.test(document.querySelector(".nt-routines")?.textContent || "")`), 5000)), "which the doc shows at its foot", await tab.js(`document.querySelector(".nt-keep")?.textContent`));

  // Archived, what keeps it goes with it, and comes back with it.
  const kept2 = async () => ((await req("GET", "/api/routines", { cookie })) as { routines: { id: string; archived?: { note?: string } | null }[] }).routines.find((r) => r.id === routine.id)?.archived;
  const went = (await req("POST", `/api/notes/${id}/archive`, { cookie, body: { archived: true } })) as { routines?: number };
  check(went.routines === 1 && (await kept2())?.note === id, "a doc archived takes the routine that keeps it with it", JSON.stringify([went.routines, await kept2()]));
  const back = (await req("POST", `/api/notes/${id}/archive`, { cookie, body: { archived: false } })) as { routines?: number };
  check(back.routines === 1 && !(await kept2()), "and brings it back", JSON.stringify(await kept2()));

  // Someone who only reads it.
  const bob = (await req("POST", "/api/auth/test-person", { body: { username: "bob", display_name: "Bob" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: bob, body: { act: "ask" } });
  await req("POST", "/api/people/bob/contact", { cookie, body: { act: "yes" } });
  await req("POST", `/api/notes/${id}/visibility`, { cookie, body: { visibility: "public" } });
  const theirs = (await req("GET", `/api/notes/${id}`, { cookie: bob })) as { guide?: string; look?: object };
  check(!theirs.guide && JSON.stringify(theirs.look) === '{"font":"mono"}', "someone who only reads it sees how it's set, and not its instructions", JSON.stringify(theirs.guide));
  const his = (await req("POST", "/api/notes", { cookie: bob, body: { title: "Bob's", text: "Hi" } })).id as string;
  await req("POST", `/api/notes/${his}/write`, { cookie: bob, body: { guide: "Only we read this." } });
  await req("POST", `/api/notes/${his}/visibility`, { cookie: bob, body: { visibility: "public" } });
  const read = (await req("GET", `/api/procs/box-1/notes/${his}`)) as { text?: string; instructions?: string };
  await req("POST", `/api/notes/${his}/people`, { cookie: bob, body: { user: "oscar" } });
  const person = (await req("GET", `/api/procs/box-1/notes/${his}`)) as { instructions?: string };
  await req("POST", `/api/notes/${his}/agents`, { cookie, body: { agent: "claude" } });
  const on = (await req("GET", `/api/procs/box-1/notes/${his}`)) as { instructions?: string };
  check(read.text === "Hi" && read.instructions === undefined && person.instructions === undefined && on.instructions === "Only we read this.", "nor does their agent, until they're put on it", JSON.stringify([read, on.instructions]));
  const btab = await t.openTab(bob);
  await btab.go(`#/notes/${id}`);
  check(!!(await until(() => btab.js(`!!document.querySelector(".blk--drawn .vz-tex math") && !document.querySelector(".nt-keep, .nh-aa, [data-nb-q]")`), 6000)), "with its formulas, and nothing to change");
  await btab.js(`document.querySelector(".blk--drawn .vz-tex").click()`);
  await sleep(200);
  check((await btab.js(`!document.querySelector(".is-editing")`)) === true, "a click opens nothing for them");

  // On a phone, and in the dark.
  const phone = await t.openTab(undefined, 390, 800);
  await phone.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await phone.go(`#/notes/${id}`);
  await until(() => phone.js(`!!document.querySelector(".blk--drawn svg") && !!document.querySelector(".vz-tex math")`));
  await sleep(900);
  check((await phone.js("document.documentElement.scrollWidth")) <= 390, "on a phone, the doc is no wider than it", String(await phone.js("document.documentElement.scrollWidth")));
  await phone.shot("doc-blocks-phone");
  check(!t.errors.length, "nothing broke on agentbook's page", t.errors.join("\n"));
} catch (e) {
  check(false, "the test ran through", (e as Error).stack);
} finally {
  await t.end();
}
