#!/usr/bin/env node
// Sheets in a browser (web/sheet/): a workbook opened on its grid, its tabs, what a cell holds, found and copied, rows
// that change while it's open, one that's long, and a phone.
// Run: node test/sheets-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, start, until } from "./harness-chrome.ts";
import { inBase64, sheetFiles } from "./sheet-sample.ts";

const t = await start("sheets-ui", 5380, 10);
const me = t.cookie;
const { id, error } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64(sheetFiles()), title: "Kayak orders" } });
check(id === "kayak-orders", "a Sheet is made as any artifact is", error);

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
await on(`${cell("B2")}.querySelector(".pill.h-green")?.textContent === "Sent" && ${cell("C2")}.querySelector(".tick.is-on") && ${cell("C3")}.querySelector(".tick:not(.is-on)") && ${cell("F2")}.querySelector(".chip")`, "an option is a pill in its colour, a checkbox ticks, a person is a chip");
await on(`${cell("G2")}.querySelector("b")?.textContent === "Two" && ${cell("G2")}.querySelector("a")?.href === "https://example.com/list" && ${cell("G5")}.classList.contains("is-bad")`, "words keep their marks and links, and an error shows as one");
await a.shot("sheet");

// ---------- around it ----------
await press("G3");
await on(`${name} === "G3" && ${holds} === "Waits on the supplier\\nCall on Monday"`, "the cell you're at has all it holds across the top");
await press("D5");
await on(`${holds} === "=SUM(D2:D4)"`, "a formula's cell, its formula");
await key("ArrowUp");
await key("ArrowUp", ", shiftKey: true");
await key("ArrowUp", ", shiftKey: true");
await on(`${name} === "D2:D4" && document.querySelector("#sum").textContent === "Sum $1,639.50  ·  3 filled"`, "the arrows move, and with Shift select: what's selected is summed");
const copied = await f.js(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); return [d.getData("text/plain"), d.getData("text/html")] })()`);
check(copied?.[0] === "$1,240.50\n$89.00\n$310.00" && /<td>\$89\.00<\/td>/.test(copied[1]), "and copied as rows other sheets take", JSON.stringify(copied));

await f.js(`document.querySelectorAll("#tabs button")[1].click()`);
await on(`${cell("B1")}?.textContent === "Needle 1" && document.querySelectorAll("#grid .r").length < 90`, "a tab of 5,000 rows draws only those in view");
await f.js(`document.querySelector("#grid").scrollTop = 1e6`);
await on(`${cell("A5000")}?.textContent === "5000"`, "and the rest as they're scrolled to");
await key("f", ", metaKey: true");
await f.js(`(() => { const i = document.querySelector("#find input"); i.value = "needle 43"; i.dispatchEvent(new Event("input")) })()`);
await on(`/^1 of \\d+$/.test(document.querySelector("#find span").textContent) && ${name} === "B43"`, "Find goes to a cell that's out of view");
await key("Escape");
await on(`document.activeElement.id === "grid"`, "and Escape is back in the cells");
check(await until(() => a.js(`/t2/.test(location.hash)`), 3000), "the address names the tab", await a.js("location.hash"));
await f.js(`document.querySelectorAll("#tabs button")[0].click()`);
await on(`${name} === "D4:D2" || ${name} === "D4" || ${name} === "D2"`, "a tab comes back where you left it");

// ---------- taken home, and on a phone ----------
const m = await t.openTab(me, 390, 780);
await m.go(`#/pages/${id}`);
f = await nextFrame();
await on(`${cell("A2")}?.textContent === "Blue kayak" && document.documentElement.scrollWidth <= innerWidth`, "on a phone, the grid scrolls and the page doesn't");
await m.shot("sheet-phone");

check(!t.errors.length, "no page had an error", t.errors.join("\n"));
await t.end();
