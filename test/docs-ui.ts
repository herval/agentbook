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
import { BLOCK, cellOf, cursorAfter, cursorIn, LINE, lineOf, paste, pickAll, tool, TOOLS } from "./harness-doc.ts";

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
  await until(() => tab.js(`document.querySelectorAll("${BLOCK}").length >= 4`));
  await tab.js(cursorAfter("Words here"));
  await tab.key("Enter");
  await tab.type("/");
  await tab.type("table");
  await until(() => tab.js(`document.querySelector('.or-ui-menu [aria-selected="true"]')?.textContent === "Table"`), 4000);
  await tab.key("Enter");
  await until(() => tab.js(`!!${cellOf(0, 0)}`), 4000);
  await tab.type("Name");
  await tab.key("Tab");
  await tab.type("Count");
  const rowsNow = `document.querySelectorAll("[data-note-doc] tr").length`;
  const size = await tab.js(`[${rowsNow}, document.querySelectorAll("[data-note-doc] th[data-w]").length]`);
  await tab.js(cursorIn(cellOf(1, 0)));
  await tab.type("One");
  await tab.click('[aria-label="Add a row"]');
  const after = await tab.js(rowsNow);
  check(size?.[0] >= 2 && after === size[0] + 1, "the / menu puts a table in, and the button under it adds a row", JSON.stringify([size, after]));
  check(await saved(mine.id, /\| Name \| Count \|[^\n]*\n\| --- [^\n]*\n\| One \|/), "what's typed in its cells is kept as a markdown table", await textOf(mine.id));
  await tab.js(cursorIn(cellOf(1, 0)));
  await tab.js(paste(`d.setData("text/plain", "a\\tb\\tc\\td\\ne\\tf\\tg\\th\\n")`));
  check(size[1] === 3 && (await saved(mine.id, /\| (One)?a \| b \| c \| d \|\n\| e \| f \| g \| h \|/)), "rows pasted from a sheet fill its cells, and it grows a column for them", await textOf(mine.id));

  // ---------- colours, a picture ----------
  await tab.js(pickAll(lineOf("Last")));
  await tab.click('.or-ui-bubble [aria-label="Color and more"]');
  await tab.click('[aria-label="Words: red"]');
  check(await saved(mine.id, /<span data-c="red">Last<\/span>/), "the toolbar colours the words picked", await textOf(mine.id));
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await tab.js(cursorAfter("Last"));
  await tab.js(paste(`d.items.add(new File([Uint8Array.from(atob("${PNG}"), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" }))`));
  check(await saved(mine.id, /!\[\]\(files\/dot\.png\)/), "a picture pasted goes up as the doc's own file", await textOf(mine.id));
  check(await until(() => tab.js(`document.querySelector('[data-is="picture"] img')?.naturalWidth === 1`), 5000), "and shows in it");

  // ---------- the doc an agent wrote: a figure, a toggle, a choice, the headings ----------
  await tab.go(`#/notes/${made.id}`);
  await until(() => tab.js(`!!document.querySelector("iframe.nb-fig")`));
  const fig = await t.frame(/files\/flow\.html/);
  check((await fig?.js("window.up")) === "blocked" && (await tab.js(`document.querySelector("iframe.nb-fig").getAttribute("sandbox")`)) === "allow-scripts", "a figure draws itself in a frame that can't reach the page");
  check(await until(() => tab.js(`Math.abs(document.querySelector("iframe.nb-fig").getBoundingClientRect().height - 333) < 30`), 5000), "as tall as it says it is", String(await tab.js(`document.querySelector("iframe.nb-fig").getBoundingClientRect().height`)));
  check(await tab.js(`!!${lineOf("More")} && !${lineOf("Under it")}`), "a toggle's lines start folded");
  await tab.click('[aria-label="Unfold"]');
  check(await until(() => tab.js(`!!${lineOf("Under it")}`), 3000), "and open with its arrow");
  check((await tab.js(`document.querySelector(".dchip--choice")?.dataset.c`)) === "blue", "a choice has the colour its choices say");

  const ours = await req("POST", "/api/notes", { cookie, body: { title: "With a date", text: "Ship on [[2026-12-15]][^1]\n\n```toc\n```\n\n## One\n\nText\n\n## Two\n\nText\n\n[^1]: Says who" } });
  await tab.go(`#/notes/${ours.id}`);
  await until(() => tab.js(`!!document.querySelector('nav[aria-label="Contents"] button')`));
  const seen = await tab.js(`({ date: document.querySelector(".dchip--date")?.textContent, toc: [...document.querySelectorAll('nav[aria-label="Contents"] button')].map((b) => b.textContent), note: document.querySelector('[data-is="note"] [data-w]')?.textContent })`);
  check(seen?.date === "Dec 15, 2026" && seen.toc.join() === "One,Two" && seen.note === "Says who", "a date reads as one, the contents list the headings, and a footnote says its words", JSON.stringify(seen));
  await tab.js(cursorAfter("Two"));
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
  await tab.js(cursorAfter("Top"));
  await tab.key("Enter");
  await tab.type("More");
  await saved(wrote.id, /Top\n\nMore/);
  check(born && (await f2?.js("window.born")) === born, "a figure doesn't start over as the doc is typed in", await textOf(wrote.id));

  // ---------- a comment on its words, which doesn't go at first ----------
  const comments = async () => (await req("GET", `/api/notes/${wrote.id}`, { cookie })).comments || [];
  await tab.js(pickAll(lineOf("End")));
  await until(async () => /Comment$/.test(await tab.js(TOOLS)), 4000);
  await tab.js(tool("Comment"));
  check(await until(() => tab.js(`!!document.activeElement?.matches(".note-rail .cc.is-on ab-box")`), 4000), "Comment opens a box beside the words picked, ready to type in");
  await tab.type("Which end?");
  await tab.js(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (o?.method !== "POST" || !/\\/comments/.test(String(u))) return f(u, o); window.fetch = f; throw new TypeError("Failed to fetch"); }; })()`);
  await tab.key("Enter");
  await until(() => tab.js(`/didn't answer/.test(document.querySelector(".toast")?.innerText || "")`), 6000);
  const unsent = await tab.js(`({ cards: document.querySelectorAll(".note-rail .cc").length, box: document.querySelector(".note-rail .cc.is-on ab-box")?.textContent, said: /You/.test(document.querySelector(".note-rail .cc").innerText), on: document.querySelector("${LINE} .cm")?.textContent })`);
  check(unsent?.cards === 1 && unsent.box === "Which end?" && !unsent.said && unsent.on === "End" && !(await comments()).length, "one that doesn't go is as it was before you sent it: its box, what you wrote, and its words shaded", JSON.stringify(unsent));
  await tab.js(`document.querySelector(".note-rail .cc.is-on ab-box").focus()`);
  await tab.key("Enter");
  check(await until(async () => (await comments()).some((c: { quote: string; msgs: { text: string }[] }) => c.quote === "End" && c.msgs[0].text === "Which end?"), 6000), "and Enter sends it again", JSON.stringify(await comments()));
  await tab.shot("docs-comment");

  // ---------- @: what each artifact is ----------
  const listed = (list: string) => until(() => tab.js(`(() => { const rows = [...document.querySelectorAll("${list} .mp-row")].filter((r) => /Kayak (board|numbers)/.test(r.querySelector(".mp-t")?.textContent) && r.querySelector(".mp-k--page")); return rows.length === 2 ? rows.map((r) => r.querySelector("small").textContent).sort().join(", ") : null; })()`), 5000);
  await tab.js(cursorAfter("More"));
  await tab.type(" ");
  await tab.type("@");
  await tab.type("Kayak");
  const inDoc = await listed(".or-ui-menu");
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

  // ---------- beside a block, and under a line ----------
  const near = await req("POST", "/api/notes", { cookie, body: { title: "Near", text: "First\n\nSecond" } });
  await tab.go(`#/notes/${near.id}`);
  await until(() => tab.js(`document.querySelector(".nh-title")?.textContent === "Near" && document.querySelectorAll("${BLOCK}").length === 2`));
  const move = (x: number, y: number) => tab.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  const line = await tab.js(`(() => { const r = ${lineOf("Second")}.getBoundingClientRect(); return [r.x + 12, r.y + r.height / 2]; })()`);
  await move(line[0], line[1]);
  const grip = `(() => { const b = document.querySelector('[aria-label="Block menu"]'); const r = b?.getBoundingClientRect(); return r?.width && getComputedStyle(b).visibility === "visible" ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`;
  const dots = await until(() => tab.js(grip), 3000);
  for (let x = line[0]; dots && x > dots[0]; x -= 2) await move(x, line[1]);
  check(!!dots && !!(await tab.js(grip)), "beside the block the mouse is on is what moves it and opens its menu, and it stays as the mouse goes there", JSON.stringify([line, dots]));
  if (dots) await tab.clickAt(dots[0], dots[1]);
  await tab.js(`[...document.querySelectorAll(".or-ui-pop [role=menuitem]")].find((b) => /^Duplicate/.test(b.textContent)).click()`);
  check(await saved(near.id, /^First\n\nSecond\n\nSecond$/), "Duplicate in it puts the block there again", await textOf(near.id));
  await tab.js(cursorAfter("First"));
  await tab.type(" ");
  await tab.type("@");
  await tab.type("Claude");
  await until(() => tab.js(`!!document.querySelector(".or-ui-menu .mp-row")`), 4000);
  await tab.key("Enter");
  const bar = `(() => { const b = document.querySelector("[data-nb-ask]"); return b && b.getBoundingClientRect().height > 20 ? b.textContent : null; })()`;
  const asks = await until(() => tab.js(bar), 4000);
  await tab.shot("docs-ask");
  await tab.key("Escape");
  check(/^Ask Claude/.test(asks) && (await until(async () => !(await tab.js(bar)), 3000)) && (await saved(near.id, /^First @claude/i)), "an agent named in a line can be asked about it right under it, and Esc leaves the mention", JSON.stringify([asks, await textOf(near.id)]));
  // Asked with Enter, and with the button: either way what's typed next is a line of its own.
  await tab.js(cursorAfter("Second"));
  for (const [says, send] of [[" by key ", () => tab.key("Enter")], ["by button ", () => tab.click("[data-nb-ask]")]] as const) {
    await tab.type(says);
    await tab.type("@");
    await tab.type("Claude");
    await until(() => tab.js(`!!document.querySelector(".or-ui-menu .mp-row")`), 4000);
    await tab.key("Enter");
    await until(() => tab.js(bar), 4000);
    await send();
    await until(async () => !(await tab.js(bar)), 3000);
  }
  await tab.type("Then on");
  const onItsOwn = await saved(near.id, /\n\nSecond by key @claude\n\nby button @claude\n\nThen on\n\nSecond$/);
  const spots = async () => {
    const n = await req("GET", `/api/notes/${near.id}`, { cookie });
    return (n.note ?? n).comments?.map((c: { spot?: string }) => c.spot).join();
  };
  const at = await until(async () => /,/.test(await spots()) && spots(), 6000);
  check(onItsOwn && at === "Second by key @claude,by button @claude", "Enter asks it there, and so does the button, and you type on in a line under it", JSON.stringify([await textOf(near.id), await spots()]));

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
  // Its comments can be there before its editor is.
  await until(() => tab.js(`!!document.querySelector(".note-rail .cc") && !!document.querySelector("${LINE} .cm")`));
  const there = await tab.js(`({ tabs: [...document.querySelectorAll(".nt-tabs a")].map((a) => a.textContent), words: document.querySelector("${LINE}")?.innerHTML, who: document.querySelector(".cc-who b")?.textContent, on: document.querySelector("${LINE} .cm")?.textContent })`);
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
  await until(() => phone.js(`!!document.querySelector("[data-note-doc] table")`));
  const wide = await phone.js("({ page: document.documentElement.scrollWidth, screen: innerWidth })");
  check(wide && wide.page <= wide.screen, "on a phone it isn't wider than the screen", JSON.stringify(wide));
  // Its head: a copy of a Claude Doc an agent changed, with the most in it. "Edited … by …" had no room there, and went
  // down the page a letter a line, with the doc under it.
  for (const width of [390, 320]) {
    await phone.cdp("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: true });
    await phone.go(`#/notes/${brought.id}`);
    await until(() => phone.js(`!!document.querySelector(".nh-tools .nh-from") && document.querySelectorAll("${BLOCK}").length > 0`));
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
