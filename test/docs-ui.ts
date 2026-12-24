#!/usr/bin/env node
// A doc's blocks in a real browser (web/components/notes/): a table typed in, its rows and columns added and pasted from
// a sheet; a date, a choice and a footnote in the words; a toggle folded; the list of headings; colours; a picture sent
// up; a figure that draws itself, in a frame that can't reach the page and doesn't start over as you type; a comment
// that doesn't go; what the @ list says each artifact is, as a message's does; tabs. Each is kept as the markdown it
// should be.
// Run: node test/docs-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { boardFiles, inBase64 } from "./board-sample.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("docs-ui", 7270, 25);
const { req, cookie } = t;
try {
  const FIGURE = `<!doctype html><title>Fig</title><div style="height:333px">Drawn <a id="l" href="https://example.com/">out</a></div><script>window.born = Math.random(); try { window.up = String(parent.document.title) } catch { window.up = "blocked" }</script>`;
  const made = await req("POST", "/api/procs/box-1/notes", { body: { title: "Plan", text: "# Plan\n\nFirst line\n\n![A flow](files/flow.html)\n\n- > More\n  - Under it\n\n## Later\n\nStatus is [[Status: Doing]]\n\n```choices\nStatus: To do | Doing:blue | Done:green\n```\n\nEnd", files: { "flow.html": Buffer.from(FIGURE).toString("base64") } } });
  check(made.status === 200 && made.id, "an agent wrote a doc with a figure", made.text?.slice(0, 300));
  const mine = await req("POST", "/api/notes", { cookie, body: { title: "Mine", text: "# Mine\n\nWords here\n\n## Second\n\nLast" } });
  await req("POST", "/api/pages/artifact", { cookie, body: { title: "Kayak board", files: inBase64(boardFiles()) } });
  await req("POST", "/api/procs/box-1/pages", { body: { title: "Kayak numbers", widgets: [{ id: "n", type: "note", data: { text: "12" } }, { id: "m", type: "note", data: { text: "4" } }] } });
  const textOf = async (id: string) => (await req("GET", `/api/notes/${id}`, { cookie })).note?.text ?? (await req("GET", `/api/notes/${id}`, { cookie })).text;
  const saved = (id: string, re: RegExp) => until(async () => re.test(await textOf(id)), 8000);
  const tab = await t.openTab();

  // ---------- a table ----------
  await tab.go(`#/notes/${mine.id}`);
  await until(() => tab.js(`document.querySelectorAll(".blk").length >= 4`));
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "Words here"); b.focus(); const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); })()`);
  await tab.key("Enter");
  await tab.type("/");
  await tab.type("table");
  await until(() => tab.js(`!!document.querySelector(".nb-pop .mp-row")`), 4000);
  await tab.key("Enter");
  await until(() => tab.js(`!!document.querySelector(".nb-table")`), 4000);
  await tab.js(`document.querySelector('.tc[data-r="0"][data-c="0"]').focus()`);
  await tab.type("Name");
  await tab.key("Tab");
  await tab.type("Count");
  const size = await tab.js(`[document.querySelectorAll(".nb-table tr").length, document.querySelectorAll(".nb-table tr:first-child .tc").length]`);
  await tab.js(`document.querySelector('.tc[data-r="1"][data-c="0"]').focus()`);
  await tab.type("One");
  await tab.click("[data-tb-row]");
  const after = await tab.js(`document.querySelectorAll(".nb-table tr").length`);
  check(size?.[0] >= 2 && after === size[0] + 1, "the / menu puts a table in, and the button under it adds a row", JSON.stringify([size, after]));
  check(await saved(mine.id, /\| Name \| Count \|[^\n]*\n\| --- [^\n]*\n\| One \|/), "what's typed in its cells is kept as a markdown table", await textOf(mine.id));
  await tab.js(`(() => { const c = document.querySelector('.tc[data-r="1"][data-c="0"]'); c.focus(); const d = new DataTransfer(); d.setData("text/plain", "a\\tb\\tc\\nd\\te\\tf\\n"); c.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  check(await saved(mine.id, /\| (One)?a \| b \| c \|[^\n]*\n\| d \| e \| f \|/), "rows pasted from a sheet fill its cells, and it grows a column for them", await textOf(mine.id));

  // ---------- colours, a picture ----------
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "Last"); b.focus(); const s = getSelection(); s.selectAllChildren(b); })()`);
  await until(() => tab.js(`!!document.querySelector(".nb-tb .f-dot")`), 4000);
  await tab.click('.nb-tb .f-dot[aria-label="red"]');
  check(await saved(mine.id, /<span data-c="red">Last<\/span>/), "the toolbar colours the words picked", await textOf(mine.id));
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "Last"); b.focus(); const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob("${PNG}"), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" })); b.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  check(await saved(mine.id, /!\[\]\(files\/dot\.png\)/), "a picture pasted goes up as the doc's own file", await textOf(mine.id));
  check(await until(() => tab.js(`document.querySelector(".nb-img img")?.naturalWidth === 1`), 5000), "and shows in it");

  // ---------- the doc an agent wrote: a figure, a toggle, a choice, the headings ----------
  await tab.go(`#/notes/${made.id}`);
  await until(() => tab.js(`!!document.querySelector("iframe.nb-fig")`));
  const fig = await t.frame(/files\/flow\.html/);
  check((await fig?.js("window.up")) === "blocked" && (await tab.js(`document.querySelector("iframe.nb-fig").getAttribute("sandbox")`)) === "allow-scripts", "a figure draws itself in a frame that can't reach the page");
  check(await until(() => tab.js(`Math.abs(document.querySelector("iframe.nb-fig").getBoundingClientRect().height - 333) < 30`), 5000), "as tall as it says it is", String(await tab.js(`document.querySelector("iframe.nb-fig").getBoundingClientRect().height`)));
  check((await tab.js(`getComputedStyle([...document.querySelectorAll(".blk")].find((b) => b.textContent.includes("Under it"))).display`)) === "none", "a toggle's lines start folded");
  await tab.click("[data-nb-fold]");
  check((await tab.js(`getComputedStyle([...document.querySelectorAll(".blk")].find((b) => b.textContent.includes("Under it"))).display`)) !== "none", "and open with its arrow");
  check((await tab.js(`document.querySelector(".dchip--choice")?.dataset.c`)) === "blue", "a choice has the colour its choices say");

  const ours = await req("POST", "/api/notes", { cookie, body: { title: "With a date", text: "Ship on [[2026-12-15]][^1]\n\n```toc\n```\n\n## One\n\nText\n\n## Two\n\nText\n\n[^1]: Says who" } });
  await tab.go(`#/notes/${ours.id}`);
  await until(() => tab.js(`!!document.querySelector(".nb-toc button")`));
  const seen = await tab.js(`({ date: document.querySelector(".dchip--date")?.textContent, toc: [...document.querySelectorAll(".nb-toc button")].map((b) => b.textContent), note: document.querySelector(".blk--fn .bt")?.textContent })`);
  check(seen?.date === "Dec 15, 2026" && seen.toc.join() === "One,Two" && seen.note === "Says who", "a date reads as one, the contents list the headings, and a footnote says its words", JSON.stringify(seen));
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "Two"); b.focus(); const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); })()`);
  await tab.type("!");
  check(await saved(ours.id, /## Two!/) && /Ship on \[\[2026-12-15\]\]\[\^1\]/.test(await textOf(ours.id)), "typing elsewhere leaves them as they were", await textOf(ours.id));

  // A figure in a doc being typed in stays as it is.
  const held = await req("POST", `/api/notes/${ours.id}/files?name=flow.html`, { cookie, body: new Uint8Array(Buffer.from(FIGURE)) });
  const figure = await fetch(`${t.URL}/api/notes/${ours.id}/files/${String(held.name || held.path).replace(/^files\//, "")}`, { headers: { cookie } });
  const alone = await fetch(figure.url, { headers: { cookie, "sec-fetch-dest": "document" } });
  check(held.status === 200 && /sandbox allow-scripts/.test(figure.headers.get("content-security-policy") || "") && alone.status === 403, "a person can put a figure in too: its code only ever runs in the doc's locked frame", JSON.stringify([held, figure.status, alone.status]));
  const wrote = await req("POST", "/api/procs/box-1/notes", { body: { title: "Board", text: "Top\n\n![A flow](files/flow.html)\n\nEnd", files: { "flow.html": Buffer.from(FIGURE).toString("base64") } } });
  await tab.go(`#/notes/${wrote.id}`);
  const f2 = await t.frame(new RegExp(`${wrote.id}/files/flow\\.html`));
  const born = await f2?.js("window.born");
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "Top"); b.focus(); const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); })()`);
  await tab.key("Enter");
  await tab.type("More");
  await saved(wrote.id, /Top\n\nMore/);
  check(born && (await f2?.js("window.born")) === born, "a figure doesn't start over as the doc is typed in", await textOf(wrote.id));

  // ---------- a comment on its words, which doesn't go at first ----------
  const comments = async () => (await req("GET", `/api/notes/${wrote.id}`, { cookie })).comments || [];
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "End"); b.focus(); getSelection().selectAllChildren(b); })()`);
  await until(() => tab.js(`[...document.querySelectorAll(".nb-tb button")].some((b) => b.textContent.trim() === "Comment")`), 4000);
  await tab.js(`[...document.querySelectorAll(".nb-tb button")].find((b) => b.textContent.trim() === "Comment").click()`);
  check(await until(() => tab.js(`!!document.activeElement?.matches(".note-rail .cc.is-on ab-box")`), 4000), "Comment opens a box beside the words picked, ready to type in");
  await tab.type("Which end?");
  await tab.js(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (o?.method !== "POST" || !/\\/comments/.test(String(u))) return f(u, o); window.fetch = f; throw new TypeError("Failed to fetch"); }; })()`);
  await tab.key("Enter");
  await until(() => tab.js(`/didn't answer/.test(document.querySelector(".toast")?.innerText || "")`), 6000);
  const unsent = await tab.js(`({ cards: document.querySelectorAll(".note-rail .cc").length, box: document.querySelector(".note-rail .cc.is-on ab-box")?.textContent, said: /You/.test(document.querySelector(".note-rail .cc").innerText), on: document.querySelector(".bt .cm")?.textContent })`);
  check(unsent?.cards === 1 && unsent.box === "Which end?" && !unsent.said && unsent.on === "End" && !(await comments()).length, "one that doesn't go is as it was before you sent it: its box, what you wrote, and its words shaded", JSON.stringify(unsent));
  await tab.js(`document.querySelector(".note-rail .cc.is-on ab-box").focus()`);
  await tab.key("Enter");
  check(await until(async () => (await comments()).some((c: { quote: string; msgs: { text: string }[] }) => c.quote === "End" && c.msgs[0].text === "Which end?"), 6000), "and Enter sends it again", JSON.stringify(await comments()));
  await tab.shot("docs-comment");

  // ---------- @: what each artifact is ----------
  const listed = (list: string) => until(() => tab.js(`(() => { const rows = [...document.querySelectorAll("${list} .mp-row")].filter((r) => /Kayak (board|numbers)/.test(r.querySelector(".mp-t")?.textContent) && r.querySelector(".mp-k--page")); return rows.length === 2 ? rows.map((r) => r.querySelector("small").textContent).sort().join(", ") : null; })()`), 5000);
  await tab.js(`(() => { const b = [...document.querySelectorAll(".bt")].find((x) => x.textContent === "More"); b.focus(); const s = getSelection(); s.selectAllChildren(b); s.collapseToEnd(); })()`);
  await tab.type(" ");
  await tab.type("@");
  await tab.type("Kayak");
  const inDoc = await listed(".nb-pop");
  check(inDoc === "Dashboard · 2 widgets, Whiteboard", `@ in a doc says a whiteboard is one, and how many widgets a dashboard has (${inDoc})`);
  await tab.shot("docs-at");
  await tab.key("Escape");
  await tab.go("#/");
  await until(() => tab.js(`!!document.querySelector("[data-launch] ab-box")`));
  await tab.click("[data-launch] ab-box");
  await tab.type("Look at ");
  await tab.type("@");
  await tab.type("Kayak");
  const inBox = await listed("#mention-pop");
  check(inBox === "Dashboard · 2 widgets, Whiteboard", `and so does @ in a message (${inBox})`);
  await tab.key("Escape");

  // ---------- a Claude Doc, from what the session read of it ----------
  const URL_ = "https://claude.ai/artifact/AbCdEfGhJkMnPqRsTuVwXy";
  const SLUG = "11111111-2222-3333-4444-555555555555";
  const frame = { slug: SLUG, url: URL_ };
  const container = { kind: "project", id: SLUG };
  const record = path.join(t.HOME, "sess-a.jsonl");
  const asked = (id: string, name: string, input: object, answer: object) => fs.appendFileSync(record, `${JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } })}\n${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: JSON.stringify({ verdict: "allow", frame, ...answer }) }] }] } })}\n`);
  const tabOf = (id: string, node: string, words: string) => asked(id, "mcp__docs__read", { ref: { object: "node", id: node }, engine: "prose", container, payload: { kind: "view" } }, { data: { xml: `<doc node='${node}' rev='1'><paragraph id='.1'><text id='.2'>${words}</text></paragraph></doc>` } });
  asked("d1", "mcp__docs__read", { ref: { object: "project", id: URL_ } }, { value: { name: "Launch plan", tabs: { f1: { order: "a" }, f2: { order: "b" } } }, files: [{ id: "f1", name: "Plan", content: { id: "n1" } }, { id: "f2", name: "Costs", content: { id: "n2" } }] });
  tabOf("d2", "n1", "Ship it <bold>soon</bold>");
  await t.hello({ transcript: record });
  const short = await req("POST", "/api/procs/box-1/artifact-doc", { body: { url: URL_ } });
  check(short.need?.length === 2 && !short.id, "a Claude Doc only part read says what to read, and makes nothing", short.text);
  tabOf("d3", "n2", "It costs a lot");
  asked("d4", "mcp__docs__query", { object: "utterance", container }, { rows: [{ seq: 1, at: "2026-12-01T10:00:00.000Z", verb: "create", id: "c1", actor: { name: "Ana" }, payload: { value: { body: "How soon?", kind: "comment", parent: { object: "node", id: "n1", label: "soon" } } } }] });
  const brought = await req("POST", "/api/procs/box-1/artifact-doc", { body: { url: URL_ } });
  check(brought.id && brought.tabs === 2 && brought.comments === 1, "and read whole, it's a doc with its tabs and comments", brought.text);
  await tab.go(`#/notes/${brought.id}`);
  await until(() => tab.js(`!!document.querySelector(".note-rail .cc")`));
  const there = await tab.js(`({ tabs: [...document.querySelectorAll(".nt-tabs a")].map((a) => a.textContent), words: document.querySelector(".bt")?.innerHTML, who: document.querySelector(".cc-who b")?.textContent, on: document.querySelector(".bt .cm")?.textContent })`);
  check(there?.tabs.join() === "Launch plan,Costs" && /<(b|strong)/.test(there.words) && there.who === "Ana" && there.on === "soon", "its page shows its tabs, its words and who said what on them", JSON.stringify(there));

  check((await tab.js(`document.querySelector('.nh-tools a[href^="https://claude.ai/"]')?.textContent`)) === "From claude.ai", "and it links back to the one it's a copy of");
  await tab.go("#/artifacts?show=claude");
  check(await until(async () => String(await tab.js(`document.querySelector("main")?.innerText`)).includes("Launch plan"), 5000), "Artifacts has it under From Claude");

  // ---------- tabs ----------
  await req("POST", "/api/notes", { cookie, body: { title: "Notes tab", text: "Second", parent: mine.id, tab: true } });
  await tab.go(`#/notes/${mine.id}`);
  await until(() => tab.js(`document.querySelectorAll(".nt-tabs a").length === 2`));
  await tab.click(".nt-tabs a:nth-of-type(2)");
  check(await until(() => tab.js(`document.querySelector(".nh-title")?.textContent === "Notes tab" && document.querySelector(".nt-tab.is-on")?.textContent === "Notes tab"`), 5000), "a doc's tabs are in a row over it, each its own doc");
  await tab.go("#/artifacts");
  await sleep(600);
  const list = await tab.js(`document.body.innerText`);
  check(list?.includes("Mine") && !list.includes("Notes tab"), "and Artifacts lists the doc, not each of its tabs");

  // ---------- a phone ----------
  const phone = await t.openTab(cookie, 390, 800);
  await phone.go(`#/notes/${mine.id}`);
  await until(() => phone.js(`!!document.querySelector(".nb-table")`));
  const wide = await phone.js("({ page: document.documentElement.scrollWidth, screen: innerWidth })");
  check(wide && wide.page <= wide.screen, "on a phone it isn't wider than the screen", JSON.stringify(wide));
  // Its head: a copy of a Claude Doc an agent changed, with the most in it. "Edited … by …" had no room there, and went
  // down the page a letter a line, with the doc under it.
  for (const width of [390, 320]) {
    await phone.cdp("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
    await phone.go(`#/notes/${brought.id}`);
    await until(() => phone.js(`!!document.querySelector(".nh-tools .nh-from") && document.querySelectorAll(".blk").length > 0`));
    const head = await phone.js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { tall: r(".nh-tools").height, when: [r(".nh-when").width, r(".nh-when").height], right: Math.max(...[...document.querySelectorAll(".nh-tools > *")].map((e) => e.getBoundingClientRect().right)), card: r(".note-card").right, page: document.documentElement.scrollWidth }; })()`);
    check(head && head.tall < 100 && head.when[0] > 60 && head.when[1] < 30 && head.right <= head.card && head.page <= width, `its head is two lines at ${width}, all of it in the card`, JSON.stringify(head));
    await phone.js(`document.querySelector(".nh-aa").click()`);
    check(await until(() => phone.js(`(() => { const l = document.querySelector(".nt-look"); return !!l && l.getBoundingClientRect().right < document.querySelector(".note-card").getBoundingClientRect().right; })()`), 4000), `and so is how it looks, at ${width}`);
  }
  check(!t.errors.length, "no error on the page", t.errors.join(" | "));
} catch (e) {
  check(false, "it ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
