#!/usr/bin/env node
// Changing a Sheet in a browser (web/sheet/, with the editor of @open-relics/react): typing in cells and formulas, the
// menus of its columns, rows and tabs, dropdowns, copying, filling and undoing, colors, merged cells and charts, what a
// second person sees of it as it happens, and one who can only see it.
// Run: node test/sheets-ui-edit.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, sleep, start, until } from "./harness-chrome.ts";
import { inBase64, sheetFiles } from "./sheet-sample.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const t = await start("sheets-ui-edit", 5395, 10);
const me = t.cookie;
const { id, error } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64(sheetFiles()), title: "Kayak orders" } });
check(isUuid(id), "a Sheet is made", error);

const taken: string[] = [];
const nextFrame = async () => {
  const x = (await t.frame(/api\/artifact/, taken))!;
  taken.push(x.id);
  return x;
};
const a = await t.openTab();
await a.go(`#/pages/${id}`);
let f = await nextFrame();
const said = (expr: string) => f.js(`(() => { try { return JSON.stringify(${expr}) } catch (e) { return String(e) } })()`);
const on = async (expr: string, label: string, also = "", ms = 15e3) => {
  const v = await until(() => f.js(`(() => { try { return !!(${expr}) } catch { return false } })()`), ms);
  check(v, label, String(await said(also || expr)));
  return v;
};
const cell = (at: string) => `document.querySelector('#grid .r[data-i="${Number(at.slice(1)) - 1}"] > .c[data-x="${at.charCodeAt(0) - 65}"]')`;
const letter = (l: string) => `document.querySelector('#grid .hd > .l[data-x="${l.charCodeAt(0) - 65}"]')`;
const row = (n: number) => `document.querySelector('#grid .r[data-i="${n - 1}"] > .g')`;
const middle = async (expr: string) => (await f.js(`(() => { const r = ${expr}?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2, l: r.x, r: r.right, t: r.y, b: r.bottom } : null })()`)) as { x: number; y: number; l: number; r: number; t: number; b: number };
const press = async (expr: string, more: object = {}) => {
  const m = await until(() => middle(expr), 3000);
  if (m) await f.click(m.x, m.y, more);
  await sleep(40);
};
const at = (c: string) => press(cell(c));
const pick = async (label: string) => {
  await press(`[...document.querySelectorAll(".mi")].find((b) => b.querySelector("span")?.textContent === ${JSON.stringify(label)})`);
  await sleep(60);
};
const text = (c: string) => `${cell(c)}?.textContent`;
const name = "document.querySelector('#name').textContent";
const holds = "document.querySelector('#holds').textContent";
const column = async (l: string) => press(letter(l), { button: "right", buttons: 2 });
const rowMenu = async (n: number) => press(row(n), { button: "right", buttons: 2 });

// ---------- typing ----------
await on(`document.querySelector(".can-edit") && ${text("A2")} === "Blue kayak"`, "the person whose Sheet this is can change it");
await at("A3");
await f.type("Long paddle");
await on(`document.activeElement.id === "edit" && document.activeElement.value === "Long paddle" && document.querySelector("#type").value === "Long paddle"`, "a letter starts a cell over, in its box and in the bar");
await t.req("POST", "/api/me/prefs", { cookie: me, body: { theme: "longhand" } });
await on(`document.documentElement.dataset.edition === "longhand" && document.activeElement.id === "edit" && document.activeElement.value === "Long paddle"`, "changing the theme keeps the draft and focus in the open cell");
await f.key("Enter");
await on(`${text("A3")} === "Long paddle" && ${name} === "A4" && document.activeElement.id === "grid"`, "Enter keeps what's typed and goes down");
await at("D4");
await f.type("100");
await f.key("Tab");
await on(`${text("D4")} === "$100.00" && ${text("D5")} === "$1,429.50" && ${name} === "E4"`, "a number typed is shown as its column shows them, and a formula over it comes out anew", `[${text("D4")}, ${text("D5")}, ${name}]`);
await f.type("5 May 2027");
await f.key("Enter");
await on(`${text("E4")} === "5 May 2027"`, "a date is read as it's typed");
await at("A8");
await f.type("Far down");
await f.key("Enter");
await on(`${text("A8")} === "Far down" && ${row(8)}.parentElement.className === "r"`, "typing under the last row makes the rows up to it");
await at("A3");
await f.key("F2");
await f.type("!");
await f.key("Escape");
await on(`${text("A3")} === "Long paddle" && document.querySelector("#edit").hidden`, "Escape leaves the cell as it was");
await at("A3");
await f.key("Backspace");
await on(`${text("A3")} === ""`, "Backspace clears");
await f.key("z", 4);
await on(`${text("A3")} === "Long paddle"`, "and Cmd+Z brings back");
await f.key("z", 12);
await on(`${text("A3")} === ""`, "which Cmd+Shift+Z does again");
await press(`document.querySelector("#bar .ib[title=Undo]")`);
await on(`${text("A3")} === "Long paddle"`, "Undo is a button too");

// ---------- a formula ----------
await at("D9");
await f.type("=SUM(");
await at("D2");
await on(`document.querySelector("#edit").value === "=SUM(D2" && document.querySelectorAll(".outlines > div").length === 1`, "pressing a cell names it in the formula, and outlines it", `[document.querySelector("#edit").value, document.querySelectorAll(".outlines > div").length]`);
const [from, to] = [await middle(cell("D2")), await middle(cell("D3"))];
await f.drag(from.x, from.y, to.x, to.y);
await on(`document.querySelector("#edit").value === "=SUM(D2:D3"`, "dragging names what's dragged over", `document.querySelector("#edit").value`);
await a.shot("edit-formula");
await f.key("Enter");
await on(`${text("D9")} === "$1,329.50"`, "its bracket is closed, and it's calculated", text("D9"));
await at("D9");
await on(`${holds} === "=SUM(D2:D3)"`, "the bar has its formula by address", holds);
await press(`document.querySelector("#holds")`);
await on(`document.activeElement.id === "type" && document.activeElement.value === "=SUM(D2:D3)"`, "pressing the bar types there");
await f.type("*2");
await f.key("Enter");
await on(`${text("D9")} === "$2,659.00"`, "and changes the cell", text("D9"));
await at("D10");
await f.type("=");
await press(`document.querySelectorAll("#tabs [role=tab]")[1]`);
await at("A3");
await on(`document.querySelector("#type").value === "=Numbers!A3"`, "a cell on another tab is named with its tab", `document.querySelector("#type").value`);
await f.key("Enter");
await on(`document.querySelector("#tabs [aria-selected=true]").textContent === "Orders" && ${text("D10")} === "$3.00"`, "and Enter is back on the formula's tab", `[document.querySelector("#tabs [aria-selected=true]").textContent, ${text("D10")}]`);

// ---------- rows, columns, and what names them ----------
await rowMenu(3);
await on(`[...document.querySelectorAll(".mi span")].map((s) => s.textContent).join() === "Cut,Copy,Cell color,Text color,Merge cells,Insert chart,Insert row above,Insert row below,Move up,Move down,Header,Delete row"`, "a row's menu", `[...document.querySelectorAll(".mi span")].map((s) => s.textContent).join()`);
await pick("Insert row above");
await on(`${text("A4")} === "Long paddle" && ${text("A3")} === ""`, "a row goes in above");
await at("D10");
await on(`${holds} === "=SUM(D2:D4)*2"`, "a formula follows the cells it names", holds);
await f.key("z", 4);
await on(`${text("A3")} === "Long paddle"`, "undone");
await column("A");
await a.shot("edit-column-menu");
await pick("Sort Z → A");
await on(`${text("A1")} === "Item" && ${text("A2")} === "Total" && ${text("A3")} === "Long paddle" && ${text("A6")} === "Blue kayak"`, "a column sorts the rows under the header", `[${text("A2")}, ${text("A3")}, ${text("A4")}, ${text("A5")}, ${text("A6")}]`);
await f.key("z", 4);
await on(`${text("A2")} === "Blue kayak" && ${text("A5")} === "Total"`, "and undone, they're back in their order");
await column("A");
await pick("Insert column right");
await on(`${letter("H")} && ${text("B2")} === "" && ${text("C2")} === "Sent"`, "a column goes in at the right");
await at("B2");
await f.type("50%");
await f.key("Enter");
await f.type("7");
await f.key("Enter");
await on(`${text("B2")} === "50%" && ${text("B3")} === "7%"`, "the first percentage in a column has the rest shown so", `[${text("B2")}, ${text("B3")}]`);
await column("B");
await pick("Delete column");
await on(`${text("B2")} === "Sent"`, "and the column goes");
const b = await middle(letter("B"));
await f.drag(b.r, b.y, b.r + 60, b.y);
await on(`Math.round(${letter("B")}.getBoundingClientRect().width) === 190`, "a column's edge is dragged wider", `${letter("B")}.getBoundingClientRect().width`);
await press(letter("B"));
const [b1, d1] = [await middle(letter("B")), await middle(letter("D"))];
await f.drag(b1.x, b1.y, d1.r - 3, d1.y);
await on(`${text("D2")} === "Sent" && ${text("C2")} === "$1,240.50"`, "a selected column is dragged past others", `[${text("B2")}, ${text("C2")}, ${text("D2")}]`);
await f.key("z", 4);
await on(`${text("B2")} === "Sent"`, "and put back");
await press(row(2));
const [r2, r4] = [await middle(row(2)), await middle(row(4))];
await f.drag(r2.x, r2.y, r4.x, r4.b - 2);
await on(`${text("A4")} === "Blue kayak" && ${text("A2")} === "Long paddle"`, "and a row past others", `[${text("A2")}, ${text("A3")}, ${text("A4")}]`);
await f.key("z", 4);

// ---------- ticks and options ----------
await press(`${cell("C4")}.querySelector(".tick")`);
await on(`${cell("C4")}.querySelector(".tick.is-on")`, "a tick, by pressing its box");
await f.key(" ");
await on(`${cell("C4")}.querySelector(".tick:not(.is-on)")`, "or with Space");
// What's under a press is drawn again before it ends: by leaving the cell that's typed in, and by the server's answer.
await at("A9");
await f.type("Rope");
await press(`${cell("C4")}.querySelector(".tick")`);
await on(`${cell("C4")}.querySelector(".tick.is-on") && ${text("A9")} === "Rope"`, "a box pressed while another cell is typed in is ticked, and what's typed is kept", text("A9"));
const box = (await middle(`${cell("C4")}.querySelector(".tick")`))!;
await f.click(box.x, box.y);
await f.mouse("mousePressed", box.x, box.y, { clickCount: 1 });
await sleep(600);
await f.mouse("mouseReleased", box.x, box.y, { clickCount: 1 });
await on(`${cell("C4")}.querySelector(".tick.is-on")`, "and one pressed as the server answers the press before");
for (let i = 0; i < 4; i++) await f.key("z", 4);
await on(`${cell("C4")}.querySelector(".tick:not(.is-on)") && ${text("A9")} === ""`, "all of that undone", text("A9"));
await at("B4");
await f.key("Enter");
await on(`[...document.querySelectorAll("#choices .chip")].map((p) => p.textContent).join() === "To do,Sent,Late"`, "a dropdown's cell lists its options", `[...document.querySelectorAll("#choices .chip")].map((p) => p.textContent).join()`);
await a.shot("edit-dropdown");
await press(`[...document.querySelectorAll("#choices .ch")].find((x) => x.textContent === "Late")`);
await on(`${cell("B4")}.querySelector(".chip")?.textContent === "Late" && document.querySelector("#choices").hidden`, "and has the one pressed");
await f.type("se");
await f.key("Enter");
await on(`${text("B4")} === "Sent"`, "typing finds one, and Enter has it", text("B4"));
await column("B");
await pick("Options");
await on(`[...document.querySelectorAll(".opt input")].map((i) => i.value).join() === "To do,Sent,Late"`, "the options are in a panel");
await a.shot("edit-options");
await f.js(`(() => { const i = document.querySelectorAll(".opt input")[1]; i.value = "Shipped"; i.dispatchEvent(new Event("input")); document.querySelector(".go").click() })()`);
await on(`${text("B2")} === "Shipped" && ${text("B4")} === "Shipped" && ${cell("B2")}.querySelector(".chip")`, "an option renamed is renamed in the cells that have it", `[${text("B2")}, ${text("B4")}]`);
await column("A");
await pick("Type");
await pick("Text");
await column("A");
await pick("Type");
await on(`[...document.querySelectorAll('.mi[aria-checked="true"] span')].map((s) => s.textContent).join() === "Text"`, "a column's type is set from its menu");
await f.key("Escape");

// ---------- filter ----------
await column("B");
await pick("Filter");
await a.shot("edit-filter");
await f.js(`[...document.querySelectorAll(".fi")].find((x) => x.textContent.startsWith("All")).querySelector("input").click()`);
await f.js(`[...document.querySelectorAll(".fi")].find((x) => x.textContent.startsWith("Late")).querySelector("input").click()`);
await f.key("Escape");
await on(`${text("A2")} === "Long paddle" && ${row(2)}.textContent === "3" && !${cell("A3")}`, "a filter leaves the rows that have what's ticked, with their own numbers", `[${text("A2")}, ${row(2)}?.textContent, ${text("A3")}]`);
await column("B");
await pick("Filter");
await f.js(`[...document.querySelectorAll(".fi")].find((x) => x.textContent.startsWith("All")).querySelector("input").click()`);
await f.key("Escape");
await on(`${text("A2")} === "Blue kayak"`, "and all of them are back");

// ---------- copying and filling ----------
const clip = (kind: string, words = "") => f.js(`(() => { const d = new DataTransfer(); if (${JSON.stringify(words)}) d.setData("text/plain", ${JSON.stringify(words)}); else for (const [type, said] of Object.entries(window.clip || {})) d.setData(type, said); document.activeElement.dispatchEvent(new ClipboardEvent(${JSON.stringify(kind)}, { clipboardData: d, bubbles: true, cancelable: true })); if (${JSON.stringify(kind)} !== "paste") window.clip = Object.fromEntries(["text/plain", "text/html"].map((type) => [type, d.getData(type)])); return d.getData("text/plain") })()`);
await at("A12");
await clip("paste", 'One\t1\n"Two, ""quoted""\nlines"\t2\n=1+2\t$3');
await on(`${text("A12")} === "One" && ${text("A13")}.startsWith('Two, "quoted"') && ${text("A14")} === "3" && ${name} === "A12:B14"`, "a block from another sheet goes in as if typed", `[${text("A12")}, ${text("A13")}, ${text("A14")}, ${name}]`);
await at("D9");
await clip("copy");
await at("E9");
await clip("paste");
await on(`${holds} === "=SUM(E2:E3)*2"`, "a formula copied names the cells beside where it goes", holds);
await f.key("z", 4);
await on(`${text("E9")} === ""`, "undone");
await at("D9");
await clip("cut");
await at("F9");
await clip("paste");
await on(`${holds} === "=SUM(D2:D3)*2" && ${text("D9")} === ""`, "and one that's cut, the same ones", holds);
await f.key("z", 4);
await on(`${text("D9")} === "$2,659.00" && document.querySelector("#tabs [aria-selected=true]").textContent === "Orders"`, "which is undone too", `[${text("D9")}, document.querySelector("#tabs [aria-selected=true]").textContent, ${name}]`);
await f.js(`document.querySelector("#grid").scrollTop = 320`);
await sleep(100);
await at("D20");
await f.type("1");
await f.key("Enter");
await f.type("3");
await f.key("Enter");
await at("D20");
await f.key("ArrowDown", 8);
const [corner, d24] = [await middle(`document.querySelector(".corner")`), await middle(cell("D24"))];
await f.drag(corner.x, corner.y, d24.x, d24.y);
await on(`${[21, 22, 23, 24].map((n) => text(`D${n}`)).join(" + ")} === "$3.00$5.00$7.00$9.00"`, "dragging the corner goes on counting", `[${text("D21")}, ${text("D22")}, ${text("D23")}, ${text("D24")}]`);

// ---------- tabs ----------
await press(`document.querySelector('#tabs [aria-label="Add tab"]')`);
await on(`[...document.querySelectorAll("#tabs [role=tab]")].map((b) => b.textContent).join() === "Orders,Numbers,Blank,Sheet4" && document.querySelectorAll(".hd > .l").length > 5`, "a new tab, with columns to type in");
await press(`document.querySelectorAll("#tabs [role=tab]")[3]`);
await pick("Rename");
await f.type("Costs");
await f.key("Enter");
await on(`document.querySelectorAll("#tabs [role=tab]")[3].textContent === "Costs"`, "renamed");
await press(`document.querySelectorAll("#tabs [role=tab]")[3]`);
await a.shot("edit-tab-menu");
await pick("Delete");
await on(`document.querySelectorAll("#tabs [role=tab]").length === 3`, "and deleted");
await f.key("z", 4);
await on(`document.querySelectorAll("#tabs [role=tab]").length === 4`, "which can be undone");
await press(`document.querySelectorAll("#tabs [role=tab]")[0]`);

// ---------- another page of it ----------
const first = f;
const other = await t.openTab(me, 1280, 900);
await other.go(`#/pages/${id}`);
f = await nextFrame();
await on(`${text("A2")} === "Blue kayak" && document.querySelector(".can-edit") && document.querySelectorAll("#tabs [role=tab]").length === 4`, "what was changed is there for a page that opens now");
await at("A2");
await f.type("Red kayak");
await f.key("Enter");
const second = f;
f = first;
await on(`${text("A2")} === "Red kayak"`, "and what's changed there shows here");
f = first;
await f.js(`document.querySelector("#grid").scrollTop = 0`);
await sleep(100);
await at("A5");
await f.key("F2");
f = second;
await rowMenu(2);
await pick("Insert row above");
await on(`${text("A3")} === "Red kayak"`, "a row goes in above in one of them");
f = first;
await on(`${text("A6")} === "Total"`, "and in the other, where a cell below is being typed in");
await f.type(" due");
await f.key("Enter");
await on(`${text("A6")} === "Total due" && ${text("A5")} === "Life jacket" && ${name} === "A7"`, "what's typed goes in the cell it was typed for", `[${text("A5")}, ${text("A6")}, ${name}]`);
f = second;

// ---------- colors, merged cells and charts ----------
const tool = (label: string) => press(`[...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === ${JSON.stringify(label)} && b.offsetWidth)`);
const fill = (c: string) => `getComputedStyle(${cell(c)}).backgroundColor`;
const block = `document.querySelector("#grid .is-block > .c")?.offsetWidth`;
await at("A3");
await tool("Cell color");
await press(`document.querySelector('.pop [aria-label="Green"]')`);
await on(`${fill("A3")} !== ${fill("A4")}`, "a cell gets a color", `[${fill("A3")}, ${fill("A4")}]`);
await at("A4");
await tool("Text color");
await press(`document.querySelector('.pop [aria-label="Purple"]')`);
await on(`getComputedStyle(${cell("A4")}).color !== getComputedStyle(${cell("A5")}).color`, "and its words another", `getComputedStyle(${cell("A4")}).color`);
await at("E12");
await f.key("ArrowRight", 8);
await tool("Merge cells");
await on(`${block} > 200`, "two are made one", block);
await at("D3");
await press(cell("D5"), { modifiers: 8 });
await tool("Insert chart");
await on(`document.querySelector(".chart.is-picked svg")`, "a chart is drawn of what's selected");
await other.shot("edit-chart");
await f.key("Escape");
await f.key("Escape");
f = first;
await on(`${fill("A3")} !== ${fill("A4")} && document.querySelector(".chart svg") && ${block} > 200`, "and the other page has all of it", `[${fill("A3")}, ${fill("A4")}, !!document.querySelector(".chart svg"), ${block}]`);

// ---------- one who can only see it ----------
const ann = (await t.req("POST", "/api/auth/test-person", { body: { username: "ann", display_name: "Ann" } })).cookie;
await t.req("POST", "/api/people/ann/contact", { cookie: me, body: { act: "ask" } });
await t.req("POST", "/api/people/oscar/contact", { cookie: ann, body: { act: "yes" } });
await t.req("POST", `/api/pages/${id}/contributors`, { cookie: me, body: { user: "ann", role: "view" } });
const v = await t.openTab(ann, 1280, 900);
await v.go(`#/pages/${id}`);
f = await nextFrame();
await on(`${text("A3")} === "Red kayak" && ${fill("A3")} !== ${fill("A4")} && document.querySelector(".chart svg") && ${block} > 200`, "one who can only see it has it as it is, opened anew");
const seen = await f.js(`[...document.querySelectorAll("button")].filter((b) => b.offsetWidth).map((b) => b.getAttribute("aria-label") || b.textContent.trim()).join()`);
check(!/color|Merge|chart|Undo|Add tab/i.test(seen), "with nothing to change", seen);
await press(`document.querySelector(".chart svg")`);
await rowMenu(3);
const offered = await f.js(`[!!document.querySelector(".chart.is-picked"), ...[...document.querySelectorAll(".mi span")].map((s) => s.textContent)].join()`);
check(!/true|color|Merge|Insert|Delete|Cut|Move/.test(offered), "nor a chart to pick, nor a menu that changes a row", offered);
await v.shot("edit-viewer");
f = second;

// ---------- a new one ----------
const n = await t.openTab(me, 1280, 900);
await n.go("#/artifacts");
await n.js(`document.querySelector(".at-new button").click()`);
await n.click("[data-new=sheet]");
await n.type("Trip costs");
await n.shot("new-sheet");
await n.key("Enter");
check(await until(() => n.js(`/pages\\/[0-9a-f-]{36}/.test(location.hash) && document.querySelector(".prof-head h1")?.textContent === "Trip costs"`), 6000), "New, Sheet takes a title and opens it", await n.js("location.hash"));
f = await nextFrame();
await on(`document.querySelector(".can-edit") && document.querySelectorAll(".hd > .l").length === 26 && ${name} === "A1"`, "with columns A to Z and nothing in them");
await at("B3");
await f.type("Ferry");
await f.key("Tab");
await f.type("€48.50");
await f.key("Enter");
await on(`${text("B3")} === "Ferry" && ${text("C3")} === "€48.50" && ${name} === "C4"`, "which take what's typed", `[${text("B3")}, ${text("C3")}, ${name}]`);
await at("B5");
await clip("paste", "3\t8\t5\t9\t=SPARKLINE(B5:E5)\t=SPARKLINE(B5:E5,{\"charttype\",\"column\"})");
await on(`${cell("F5")}.querySelector("svg polyline") && ${cell("G5")}.querySelectorAll("svg rect").length === 4`, "SPARKLINE draws the numbers beside it", `${cell("F5")}?.innerHTML`);
await n.shot("new-sheet-open");

// ---------- in the dark, and by finger ----------
await first.js(`document.documentElement.dataset.theme = "dark"`);
await a.shot("edit-dark");
const m = await t.openTab(me, 390, 780);
await m.go(`#/pages/${id}`);
f = await nextFrame();
await on(`document.querySelector(".can-edit") && ${cell("A2")} && document.documentElement.scrollWidth <= innerWidth`, "on a phone, the page doesn't scroll sideways");
const tap = async (expr: string) => {
  const r = await until(() => middle(expr), 3000);
  if (r) await f.tap(r.x, r.y);
};
await m.js(`window.scrollTo(0, 400)`);
await sleep(300);
await tap(cell("A4"));
await on(`${name} === "A4" && document.querySelector("#edit").hidden`, "a finger's tap selects a cell", `[${name}, matchMedia("(pointer: coarse)").matches]`);
await tap(cell("A4"));
await on(`document.activeElement.id === "edit" && document.activeElement.value === ${text("A4")}`, "and a second one types in it");
await f.type("!");
await m.shot("edit-phone");
await f.key("Enter");
await on(`${text("A4")}.endsWith("!")`, "which is kept");
await tap(row(4));
await tap(row(4));
await on(`[...document.querySelectorAll(".mi span")].some((s) => s.textContent === "Delete row")`, "a row's number has its menu at the second tap");
await m.shot("edit-phone-row");
await f.key("Escape");
await press(`${letter("A")}.querySelector(".lm")`);
await on(`[...document.querySelectorAll(".mi span")].some((s) => s.textContent === "Sort A → Z")`, "and a column's letter has a button for it");

await sleep(200);
check(!t.errors.length, "no page had an error", t.errors.join("\n"));
await t.end();
