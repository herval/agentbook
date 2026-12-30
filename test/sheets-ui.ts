#!/usr/bin/env node
// Sheets in a browser (web/sheet/, with the editor of @open-relics/react): a workbook opened on its grid, its tabs, what a
// cell holds, found and copied, rows that change while it's open, one that's long, and a phone.
// Run: node test/sheets-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, start, sleep, until } from "./harness-chrome.ts";
import { inBase64, sheetFiles } from "./sheet-sample.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const t = await start("sheets-ui", 5380, 10);
const me = t.cookie;
const { id, error } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64(sheetFiles()), title: "Kayak orders" } });
check(isUuid(id), "a Sheet is made as any artifact is", error);

const taken: string[] = [];
const nextFrame = async () => {
  const x = await t.frame(/api\/artifact/, taken);
  if (x) taken.push(x.id);
  return x!;
};
const a = await t.openTab();
await a.go(`#/pages/${id}`);
let f = await nextFrame();
const on = async (expr: string, label: string, ms = 6000) => {
  const v = await until(() => f.js(expr), ms);
  check(v, label, String(await f.js(`(() => { try { return JSON.stringify(${expr}) } catch (e) { return String(e) } })()`)));
  return v;
};
// A cell of the grid, by its address on the tab that's open.
const cell = (at: string) => `document.querySelector('#grid .r[data-i="${Number(at.slice(1)) - 1}"] > .c[data-x="${at.charCodeAt(0) - 65}"]')`;
const press = async (at: string) => {
  const r = await f.js(`(() => { const r = ${cell(at)}.getBoundingClientRect(); return { x: r.x + Math.min(20, r.width / 2), y: r.y + r.height / 2 } })()`);
  await f.click(r.x, r.y);
};
const key = (k: string, more = "") => f.js(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true ${more} }))`);
const name = "document.querySelector('#name').textContent";
const holds = "document.querySelector('#holds').textContent";

// ---------- opened ----------
await on(`${cell("A2")}?.textContent === "Blue kayak"`, "a Sheet opens on its first tab's cells");
await on(`[...document.querySelectorAll("#tabs [role=tab]")].map((b) => b.textContent).join() === "Orders,Numbers,Blank"`, "with its tabs");
await on(`${cell("D2")}.textContent === "$1,240.50" && ${cell("E2")}.textContent === "4 Mar 2027" && ${cell("D5")}.textContent === "$1,639.50"`, "its numbers and dates are shown in their column's format, a formula's value too");
await on(`${cell("B2")}.querySelector(".chip")?.textContent === "Sent" && ${cell("B2")}.querySelector(".chip").style.getPropertyValue("--of") !== ${cell("B3")}.querySelector(".chip").style.getPropertyValue("--of") && ${cell("C2")}.querySelector(".tick.is-on") && ${cell("C3")}.querySelector(".tick:not(.is-on)") && ${cell("F2")}.querySelector(".chip")?.textContent === "Ana Prado"`, "an option has its colour, a checkbox ticks, a person is a chip");
await on(`${cell("G2")}.querySelector("b")?.textContent === "Two" && ${cell("G2")}.querySelector("a")?.href === "https://example.com/list" && ${cell("G5")}.classList.contains("is-bad")`, "words keep their marks and links, and an error shows as one");
await a.shot("sheet");

// ---------- around it ----------
await press("G3");
await on(`${name} === "G3" && ${holds} === "Waits on the supplier\\nCall on Monday"`, "the cell you're at has all it holds across the top");
await press("D5");
await on(`${holds} === "=SUM(D2:D4)"`, "a formula's cell, its formula");
// Changing the account theme updates the tools without reloading the grid or losing the selection.
for (const theme of ["slip", "original", "cutout"]) {
  await t.req("POST", "/api/me/prefs", { cookie: me, body: { theme } });
  await on(`(document.documentElement.dataset.edition || "original") === "${theme}" && ${name} === "D5" && ${holds} === "=SUM(D2:D4)"`, `${theme} keeps the selected cell and formula`);
}
await key("ArrowUp");
await key("ArrowUp", ", shiftKey: true");
await key("ArrowUp", ", shiftKey: true");
await on(`${name} === "D2:D4" && document.querySelector("#sum").textContent === "Sum $1,639.50  ·  3 filled"`, "the arrows move, and with Shift select: what's selected is summed");
const copied = await f.js(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return [d.getData("text/plain"), d.getData("text/html")] })()`);
check(copied?.[0] === "$1,240.50\n$89.00\n$310.00" && /<td>\$89\.00<\/td>/.test(copied[1]), "and copied as rows other sheets take", JSON.stringify(copied));

await f.js(`document.querySelectorAll("#tabs button")[1].click()`);
await on(`${cell("B1")}?.textContent === "Needle 1" && document.querySelectorAll("#grid .r").length < 90`, "a tab of 5,000 rows draws only those in view");
await f.js(`document.querySelector("#grid").scrollTop = 4990 * document.querySelector("#grid .r[data-i]").offsetHeight`);
await on(`${cell("A5000")}?.textContent === "5000"`, "and the rest as they're scrolled to");
await key("f", ", metaKey: true");
await f.js(`(() => { const i = document.querySelector("#find input"); i.value = "needle 43"; i.dispatchEvent(new Event("input")) })()`);
await on(`/^1 of \\d+$/.test(document.querySelector("#find span").textContent) && ${name} === "B43"`, "Find goes to a cell that's out of view");
await key("Escape");
await on(`document.activeElement.id === "grid"`, "and Escape is back in the cells");
check(await until(() => a.js(`/t2/.test(location.hash)`), 3000), "the address names the tab", await a.js("location.hash"));
await f.js(`document.querySelectorAll("#tabs button")[0].click()`);
await on(`${name} === "D4:D2" || ${name} === "D4" || ${name} === "D2"`, "a tab comes back where you left it");

// ---------- files, out and in ----------
// What a page saves isn't saved, but kept here; and what's picked is the file given.
const keepHere = () => a.js(`(() => {
  const made = URL.createObjectURL;
  let last = null;
  URL.createObjectURL = (b) => made.call(URL, (last = b));
  const go = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { this.download ? (window.saved = { name: this.download, text: last.text() }) : go.call(this) };
  const pick = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return pick.call(this);
    const d = new DataTransfer();
    d.items.add(new File(["Item,Qty,Price\\nTent,2,$80.00\\nStove,3,$45.50\\n,,=SUM(C2:C3)\\n"], "Camp list.csv"));
    this.files = d.files;
    this.dispatchEvent(new Event("change"));
  };
})()`);
await keepHere();
const tabMenu = async (n: number, label: string) => {
  await f.click(...(await f.js(`(() => { const r = document.querySelectorAll("#tabs [role=tab]")[${n}].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`) as [number, number]));
  // The menu goes over its tab once it's drawn.
  await sleep(150);
  const r = await until(() => f.js(`(() => { const r = [...document.querySelectorAll(".mi")].find((x) => x.textContent === ${JSON.stringify(label)})?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2] })()`), 3000);
  await a.shot("sheet-tab-menu");
  if (r) await f.click(...(r as [number, number]));
};
await tabMenu(0, "Download CSV");
const saved = await until(() => a.js(`(async () => window.saved && [window.saved.name, await window.saved.text])()`), 4000);
check(saved?.[0] === "Orders.csv" && /^\ufeff?Item,State,/.test(saved[1]) && /\r\nBlue kayak,Sent,TRUE,"\$1,240\.50",4 Mar 2027,/.test(saved[1]) && /"Waits on the supplier\nCall on Monday"/.test(saved[1]), "a tab is saved as a CSV from its menu, its cells as they're shown", JSON.stringify([saved, await f.js(`document.querySelector("#say")?.textContent`), await a.js(`document.querySelector(".toast, dialog[open]")?.textContent`)]));
await a.shot("csv-out");
await a.click('button[aria-label="Download"]');
check((await a.js(`[...document.querySelectorAll('.at-down [role="menuitem"]')].map((x) => x.textContent + " " + x.getAttribute("href")).join()`)) === `HTML (.html) /api/pages/${id}/download?as=html,Excel (.xlsx) /api/pages/${id}/download,Open Relics (.relic) /api/pages/${id}/download?as=relic`, "and Download has the whole of it, as one HTML file, an Excel file or a package");

await a.go("#/artifacts");
await until(() => a.js(`!!document.querySelector(".at-menu, .ls-page .row-acts")`), 5000);
await a.js(`[...document.querySelectorAll(".row-acts button, .row-acts summary, .row-acts [role=button]")].find((b) => /Import/.test(b.textContent))?.click()`);
await until(() => a.js(`!!document.querySelector('[data-import="file"]')`), 3000);
await a.shot("import-menu");
await keepHere();
await a.js(`document.querySelector('[data-import="file"]').click()`);
check(await until(() => a.js(`/pages\\/[0-9a-f-]{36}/.test(location.hash) && /camp.list/i.test(document.querySelector(".prof-head h1")?.textContent)`), 8000), "a CSV picked under Import is a Sheet, which opens", await a.js("location.hash"));
f = await nextFrame();
await on(`${cell("A2")}?.textContent === "Tent" && ${cell("C4")}.textContent === "$171.00".replace("171.00", "125.50") && document.querySelector("#tabs [role=tab]").textContent === "Sheet1"`, "its formulas calculated, its numbers as they were");
await a.shot("csv-in");
await a.go("#/artifacts");
await until(() => a.js(`!!document.querySelector(".ls-page .row-acts")`), 5000);
await a.js(`fetch("/api/pages/${id}/download").then((r) => r.blob()).then((b) => {
  const d = new DataTransfer();
  d.items.add(new File([b], "Kayaks 2027.xlsx"));
  for (const type of ["dragover", "drop"]) document.querySelector(".ls-page").dispatchEvent(new DragEvent(type, { dataTransfer: d, bubbles: true, cancelable: true }));
})`);
check(await until(() => a.js(`/pages\\/[0-9a-f-]{36}/.test(location.hash) && /kayaks 2027/i.test(document.querySelector(".prof-head h1")?.textContent)`), 8000), "an Excel file dropped on Artifacts is one too", await a.js("location.hash + ' ' + (document.querySelector('.toast')?.textContent || '')"));
f = await nextFrame();
await on(`${cell("A2")}?.textContent === "Blue kayak" && ${cell("D2")}.textContent === "$1,240.50" && ${cell("E2")}.textContent === "4 Mar 2027" && ${cell("B2")}.querySelector(".chip")?.textContent === "Sent" && ${cell("C2")}.querySelector(".tick.is-on") && [...document.querySelectorAll("#tabs [role=tab]")].map((b) => b.textContent).join() === "Orders,Numbers,Blank"`, "a Sheet's own Excel file has its tabs, formats, dropdown and ticks");
await a.shot("xlsx-in");

// ---------- one from another Open Relics app ----------
// What agentbook makes none of itself, and keeps as it came: a cell over several, colors by a rule, a chart.
const theirs = {
  "sheet.json": JSON.stringify({ tabs: [{ id: "t1", name: "Costs", columns: [{ id: "month", width: 120 }, { id: "cost", width: 120, format: "$#,##0" }], conditionalFormats: [{ range: "B2:B4", when: { ">": 100 }, style: { fill: "red" } }], charts: [{ id: "c1", kind: "bar", title: "June went over", x: "A2:A4", series: [{ values: "B2:B4" }], at: "C1:F8" }] }] }),
  "rows.json": JSON.stringify({ t1: [{ cells: { month: "Costs, first half" }, merged: { month: { columns: 2 } } }, ...[["Apr", 80], ["May", 95], ["Jun", 140]].map(([month, cost]) => ({ cells: { month, cost } }))] }),
};
const { id: from } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64(theirs), title: "Costs" } });
await a.go(`#/pages/${from}`);
f = await nextFrame();
const block = `document.querySelector("#grid .is-block > .c")`;
const fill = (at: string) => `getComputedStyle(${cell(at)}).backgroundColor`;
await on(`${block}.textContent === "Costs, first half" && ${block}.offsetWidth > 230 && ${fill("B4")} !== ${fill("B3")} && /June went over/.test(document.querySelector("#grid .chart").textContent)`, "one from another app shows its merged cells, its colors by rule and its chart");
await a.shot("sheet-looks");
const line = await f.js(`(() => { const r = document.querySelector('#grid .r[data-i="2"] > .g').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`);
await f.click(line[0], line[1], { button: "right", buttons: 2 });
await sleep(150);
const above = await f.js(`(() => { const r = [...document.querySelectorAll(".mi")].find((x) => /^Insert row above/.test(x.textContent)).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`);
await f.click(above[0], above[1]);
await on(`${cell("B5")}.textContent === "$140" && ${fill("B5")} !== ${fill("B4")}`, "which go with their cells when a row goes in above");
const kept = await until(() => f.js(`fetch("_sheet/rows.json").then((r) => r.json()).then(({ rows }) => { const tab = rows.find(([path]) => path === "sheet/shape")[1].tabs[0]; return tab.charts[0].x === "A2:A5" && tab })`), 5000);
check(kept?.conditionalFormats?.[0]?.range === "B2:B5" && kept.charts[0].series[0].values === "B2:B5", "and are kept so", JSON.stringify(kept));

// ---------- on a phone ----------
const m = await t.openTab(me, 390, 780);
await m.go(`#/pages/${id}`);
f = await nextFrame();
await on(`${cell("A2")}?.textContent === "Blue kayak" && document.documentElement.scrollWidth <= innerWidth`, "on a phone, the grid scrolls and the page doesn't");
await m.shot("sheet-phone");

check(!t.errors.length, "no page had an error", t.errors.join("\n"));
await t.end();
