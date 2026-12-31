#!/usr/bin/env node
// Whiteboards in a browser (web/board/, with the editor of @open-relics/react): one opened and drawn, its pages, moved over
// and brought closer; changed by hand (add, move, resize, type, connect, group, color, delete, undo, its pages), what others
// change while it's open, one who can only see it, dark, a phone, a long one, and full screen.
// Run: node test/boards-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import { check, start, sleep, until } from "./harness-chrome.ts";
import { boardFiles, inBase64 } from "./board-sample.ts";
import { GONE } from "../plugin/shared/app-rows.ts";
import { boardText, blankBoard } from "../plugin/shared/board.ts";
import { isUuid } from "../plugin/shared/ids.ts";

type Json = Record<string, any>;
const t = await start("boards-ui", 5400, 10);
const me = t.cookie;
const made = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64(boardFiles()), title: "Kayak orders" } });
check(isUuid(made.id), "a whiteboard is made as any artifact is", made.text);

const taken: string[] = [];
const nextFrame = async () => {
  const x = await t.frame(/api\/artifact/, taken);
  if (x) taken.push(x.id);
  await until(() => x!.js("document.documentElement.classList.contains('is-ready')"), 8000);
  return x!;
};
const a = await t.openTab(undefined, 1500, 1000);
await a.go(`#/pages/${made.id}`);
let f = await nextFrame();
const on = async (expr: string, label: string, ms = 6000) => {
  const v = await until(() => f.js(expr), ms);
  check(v, label, v ? "" : String(await f.js(`(() => { try { return JSON.stringify(${expr}) } catch (e) { return String(e) } })()`)).slice(0, 300));
  return v;
};
const words = (id: string) => `[...(document.querySelector('#stage [data-id="${id}"]')?.querySelectorAll("text") || [])].map((x) => x.textContent).join("|")`;
const ids = `[...document.querySelectorAll("#stage > g")].map((g) => g.dataset.id)`;
// Where an element is on the screen: its first drawn box or line.
const at = async (id: string): Promise<{ x: number; y: number; w: number; h: number }> => {
  const r = await f.js(`(() => { const r = document.querySelector('#stage [data-id="${id}"]')?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height } })()`);
  return r || { x: 0, y: 0, w: 0, h: 0 };
};
const mid = async (id: string) => ((r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 }))(await at(id));
const press = (sel: string) => f.js(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return "nothing at " + ${JSON.stringify(sel)}; b.click(); return true })()`);
const item = (label: string) => f.js(`(() => { const b = [...document.querySelectorAll(".menu .mi")].find((x) => x.querySelector("span")?.textContent === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true })()`);
// The board as agentbook has it.
const rows = async (id = made.id): Promise<Record<string, Json>> => {
  const r = await t.req("POST", `/api/pages/${id}/use`, { cookie: me, body: { op: "board.since", args: { since: 0, marks: {} } } });
  return Object.fromEntries((r.value?.rows || []).map(([p, d]: [string, Json]) => [p.replace(/^elements\//, ""), d]));
};
const kept = async (is: (r: Record<string, Json>) => unknown, label: string, id = made.id) => {
  let last: Record<string, Json> = {};
  const v = await until(async () => is((last = await rows(id))), 6000);
  check(v, label, v ? "" : JSON.stringify(last).slice(0, 900));
  return last;
};
const key = async (k: string, mods = 0) => f.key(k, mods);
const [SHIFT, CMD] = [8, 4];

// ---------- opened ----------
await on(`${ids}.join() === "e1,e2,e3,e4,e5,e6,e7,e8,e9,e10,e11,e12"`, "a whiteboard opens on its first page, its elements back to front");
await on(`document.documentElement.dataset.edition === "cutout" && getComputedStyle(document.querySelector("#tools")).borderTopLeftRadius === "2px"`, "the Whiteboard toolbar uses Cutout");
await on(`${words("e3")} === "Cart|Up to 9 kayaks" && document.querySelector('[data-id="e3"] text').getAttribute("font-weight") === "650"`, "a shape has its words, their marks as weight");
await on(`${words("e1")} === "Shop" && ${words("e7")} === "yes" && ${words("e8")} === "Ask Bea about|shipping|Oscar"`, "a section its title, an arrow its label, a sticky note who wrote it");
await on(`${words("e9")} === "Kayak|Price|Blue|$1,240|Red|$990"`, "a table its cells");
await on(`${words("e10")} === "Picture: The shop" && document.querySelector('[data-id="e10"] .other')`, "and a picture that isn't there is a box with its name");
const { x: bx, w: bw } = await at("e1");
check(bx >= 0 && bw > 400, "all of it is in view", JSON.stringify({ bx, bw }));
await on(`document.querySelector("#tools").hidden === false && document.querySelectorAll("#tools [data-tool]").length === 8 && document.querySelector("#tools [data-tool=select]").getAttribute("aria-pressed") === "true"`, "who may change it has tools");
await a.shot("board");

// ---------- around it ----------
await on(`document.querySelector("#pages span").textContent === "Order"`, "it says which page you're on");
await press("#pages");
await on(`[...document.querySelectorAll(".menu .mi span")].map((x) => x.textContent).join() === "Order,Returns,Add page"`, "and lists them");
await item("Returns");
await on(`${ids}.join() === "e13" && ${words("e13")} === "Back in a box"`, "another page has its own elements");
await until(() => a.js("location.hash.includes('in=p2')"));
check(await a.js("location.hash.includes('in=p2')"), "and an address of its own");
await press("#pages");
await item("Order");
await on(`${ids}.length === 12`, "and back");
const zoomed = async () => Number((await f.js(`document.querySelector("#zoom .fit").textContent`)).replace("%", ""));
const z0 = await zoomed();
await press('#zoom [aria-label="Zoom in"]');
const z1 = await zoomed();
check(z1 > z0, "its zoom is said, and goes closer", `${z0} ${z1}`);
await f.js(`document.querySelector("#board").dispatchEvent(new WheelEvent("wheel", { deltaY: 60, ctrlKey: true, clientX: 300, clientY: 300, bubbles: true, cancelable: true }))`);
check((await zoomed()) < z1, "a pinch on a trackpad goes away");
const before = await at("e3");
await f.js(`document.querySelector("#board").dispatchEvent(new WheelEvent("wheel", { deltaX: 40, deltaY: 30, clientX: 300, clientY: 300, bubbles: true, cancelable: true }))`);
const after = await at("e3");
check(Math.abs(before.x - after.x - 40) < 1 && Math.abs(before.y - after.y - 30) < 1, "a wheel moves over it", JSON.stringify({ before, after }));
await press("#zoom .fit");
check((await zoomed()) === z0, "and Fit shows it whole again");

// ---------- moved, resized, connected ----------
const cart = await mid("e3");
await f.click(cart.x, cart.y);
await on(`document.querySelectorAll("#over .pick").length === 1 && document.querySelectorAll("#over [data-h]").length === 12 && !document.querySelector("#pick").hidden`, "a click picks an element: its handles, and what can be done to it");
const k = z0 / 100;
await f.drag(cart.x, cart.y, cart.x + 10 * k, cart.y + 160 * k);
let r = await kept((x) => x.e3.x !== 24 || x.e3.y !== 140, "a drag moves it, and that's kept");
check(Math.abs(r.e3.y - 300) < 12 && r.e3.text === "**Cart**\nUp to 9 kayaks" && r.e4.y === 130, "where it was let go, and nothing else changed", JSON.stringify(r.e3));
await key("z", CMD);
await kept((x) => x.e3.x === 24 && x.e3.y === 140, "Cmd+Z takes it back");
await key("z", CMD | SHIFT);
await kept((x) => Math.abs(x.e3.y - 300) < 12, "and Shift makes it again");
await key("z", CMD);
await kept((x) => x.e3.y === 140, "and back once more");
const corner = await f.js(`(() => { const r = document.querySelector('#over [data-h="se"] .pull').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
await f.drag(corner.x, corner.y, corner.x + 40 * k, corner.y + 30 * k);
r = await kept((x) => x.e3.w > 200, "a corner pulled makes it larger");
check(Math.abs(r.e3.w - 220) < 3 && Math.abs(r.e3.h - 130) < 3 && r.e3.x === 24, "by as much as it was pulled", JSON.stringify(r.e3));
const dot = await f.js(`(() => { const r = document.querySelector('#over [data-h="out:bottom"] .dot').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
const table = await mid("e9");
await f.drag(dot.x, dot.y, table.x, table.y);
r = await kept((x) => Object.entries(x).some(([id, d]) => id.startsWith("e14.") && d.type === "arrow"), "a dot beside it, dragged to another, is an arrow");
const [arrow, its] = Object.entries(r).find(([id]) => id.startsWith("e14."))!;
check(its.from === "e3" && its.to === "e9" && its.fromSide === "bottom", "from one to the other", JSON.stringify(its));
await on(`document.querySelector("#over .line") && document.querySelectorAll('#over [data-h="from"],#over [data-h="to"]').length === 2`, "picked, with an end to pull at each side");
const end = await f.js(`(() => { const r = document.querySelector('#over [data-h="to"] .end').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
const picture = await mid("e10");
await f.drag(end.x, end.y, picture.x, picture.y);
await kept((x) => x[arrow]?.to === "e10", "an end goes to another element");

// ---------- typed ----------
const twice = async (p: { x: number; y: number }) => {
  await f.click(p.x, p.y);
  await f.click(p.x, p.y, { clickCount: 2 });
};
await twice(await mid("e4"));
await on(`document.querySelector("#words:not([hidden])")?.value === "In stock?" && document.activeElement.id === "words"`, "a double click types in it, over its words");
await a.shot("board-typing");
await f.type("Any left?");
await key("Escape");
await kept((x) => x.e4.text === "Any left?", "Escape keeps what's typed");
await on(`${words("e4")} === "Any left?" && document.querySelector("#words").hidden`, "and shows it");
const cell = await f.js(`(() => { const r = [...document.querySelectorAll('[data-id="e9"] text')].find((x) => x.textContent === "$990").getBoundingClientRect(); return { x: r.x + 4, y: r.y + r.height / 2 } })()`);
await twice(cell);
await on(`document.querySelector("#words:not([hidden])")?.value === "$990"`, "a table's cell is typed in too");
await f.type("$1,100");
await key("Escape");
r = await kept((x) => x.e9.rows.r3.c2 === "$1,100", "and kept");
check(r.e9.rows.r3.c1 === "Red" && r.e9.rows.r2.c2 === "$1,240" && r.e9.cols.c1.w === 160, "the rest of the table as it was", JSON.stringify(r.e9));
await twice(await mid("e7"));
await on(`document.querySelector("#words:not([hidden])")?.value === "yes"`, "an arrow's label as well");
await f.type("some left");
await key("Enter");
await kept((x) => x.e7.label === "some left", "which Enter keeps");

// ---------- new ones ----------
const empty = await f.js(`(() => { const b = document.querySelector("#board").getBoundingClientRect(); const e = document.querySelector('[data-id="e8"]').getBoundingClientRect(); return { x: Math.min(b.right - 70, e.right + 90), y: e.bottom + 60 } })()`);
await key("n");
await on(`document.querySelector("#tools [data-tool=note]").getAttribute("aria-pressed") === "true"`, "a key takes a tool");
await f.click(empty.x, empty.y);
await on(`document.activeElement.id === "words"`, "a click with it puts a sticky note there, and types in it");
await f.type("Paint them all");
await key("Escape");
r = await kept((x) => Object.values(x).some((d) => d.type === "note" && d.text === "Paint them all"), "which is kept");
const [note, noteIs] = Object.entries(r).find(([, d]) => d.text === "Paint them all")!;
check(noteIs.author === "Oscar" && noteIs.color === "yellow" && noteIs.w === 180 && !noteIs.by, "with who wrote it", JSON.stringify(noteIs));
await on(`document.querySelector("#tools [data-tool=select]").getAttribute("aria-pressed") === "true"`, "and the tool goes back to picking");
await press("#tools [data-tool=shape]");
await on(`document.querySelectorAll(".choose button").length === 12`, "Shape has every kind there is");
await a.shot("board-shapes");
await press('.choose button[aria-label="Hexagon"]');
const low = await f.js(`(() => { const r = document.querySelector('[data-id="e9"]').getBoundingClientRect(); return { x: r.x + 20, y: r.bottom + 24 } })()`);
await f.drag(low.x, low.y, low.x + 140, low.y + 60);
await f.type("Ship");
await key("Escape");
r = await kept((x) => Object.values(x).some((d) => d.kind === "hexagon" && d.text === "Ship"), "one drawn is as large as it was dragged");
const [hex, hexIs] = Object.entries(r).find(([, d]) => d.kind === "hexagon")!;
check(Math.abs(hexIs.w - 140 / k) < 6 && Math.abs(hexIs.h - 60 / k) < 6, "of the kind that was picked", JSON.stringify(hexIs));
await key("t");
await f.click(low.x + 260, low.y + 20);
await on(`document.activeElement.id === "words"`, "Text starts with typing");
await f.type("Open on Sundays");
await key("Escape");
await kept((x) => Object.values(x).some((d) => d.type === "text" && d.text === "Open on Sundays" && !d.wrap), "and is made of what's typed");
const before17 = Object.keys(await rows()).length;
await key("t");
await f.click(low.x + 260, low.y + 80);
await on(`document.activeElement.id === "words"`, "");
await key("Escape");
await on(`document.querySelector("#words").hidden && !${ids}.some((id) => id.startsWith("e18"))`, "with nothing typed, none is");
check(Object.keys(await rows()).length === before17, "nor kept");

// ---------- what's done to those picked ----------
const hexAt = await mid(hex);
await f.click(hexAt.x, hexAt.y);
await press('#pick [aria-label="Color"]');
await press('.choose button[aria-label="Green"]');
await kept((x) => x[hex].color === "green", "a color is picked from the bar over it");
await key("d", CMD);
r = await kept((x) => Object.values(x).filter((d) => d.kind === "hexagon").length === 2, "Cmd+D makes another");
const other = Object.keys(r).find((id) => r[id].kind === "hexagon" && id !== hex)!;
check(r[other].x === r[hex].x + 24 && r[other].color === "green" && r[other].text === "Ship", "beside it, the same", JSON.stringify(r[other]));
// Behind the others and in front, where the order that's kept doesn't name what was made by hand.
const stack: string[] = await f.js(ids);
const order = r["board/meta"].order.join();
await press('#pick [aria-label="More"]');
await item("Send to back");
await on(`${ids}[0] === "${other}"`, "Send to back puts it behind them all");
await key("z", CMD);
await on(`${ids}.join() === "${stack.join()}"`, "and undo where it was");
await kept((x) => x["board/meta"].order.join() === order, "which is kept");
await key("z", CMD | SHIFT);
await on(`${ids}[0] === "${other}"`, "redo sends it back again");
await key("z", CMD);
await on(`${ids}.join() === "${stack.join()}"`, "and undo where it was, once more");
const left0 = await at(hex);
await f.click(left0.x + 12 * k, left0.y + left0.h / 2);
await key("]");
await on(`${ids}.join() === "${[...stack.filter((id) => id !== hex), hex].join()}"`, "] brings one in front of them all");
await key("z", CMD);
await on(`${ids}.join() === "${stack.join()}"`, "and undo where it was");
const otherAt = await mid(other);
await f.click(otherAt.x, otherAt.y);
await f.js(`document.querySelector("#board").dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))`);
const noteAt = await mid(note);
await f.click(noteAt.x, noteAt.y, { modifiers: SHIFT });
await on(`document.querySelectorAll("#over .pick").length === 2`, "Shift picks one more");
await key("g", CMD);
r = await kept((x) => x[other].groups?.length === 1 && x[other].groups[0] === x[note].groups?.[0], "Cmd+G groups them");
await key("Escape");
await on(`!document.querySelector("#over .pick")`, "Escape lets go of them");
await f.click(noteAt.x, noteAt.y);
await on(`document.querySelectorAll("#over .pick").length === 2`, "and one picks the other then");
await key("ArrowRight", SHIFT);
const was = r;
await kept((x) => x[other].x === was[other].x + 24 && x[note].x === was[note].x + 24, "an arrow key moves both");
await key("Delete");
await kept((x) => !x[other] && !x[note], "Delete takes them off");
await key("z", CMD);
await kept((x) => x[other] && x[note]?.text === "Paint them all", "and undo puts them back");
await key("Escape");
// A section, with what's in it.
const title = await f.js(`(() => { const r = document.querySelector('[data-id="e1"] text').getBoundingClientRect(); return { x: r.x + 10, y: r.y + 8 } })()`);
const then = await rows();
await f.drag(title.x, title.y, title.x, title.y + 20 * k);
r = await kept((x) => x.e1.y !== then.e1.y, "a section is dragged by its title");
check(r.e4.y - then.e4.y === r.e1.y - then.e1.y && r.e5.y - then.e5.y === r.e1.y - then.e1.y && r.e8.y === then.e8.y, "with what's in it", JSON.stringify([r.e1, r.e4, r.e8]));
await key("z", CMD);
await kept((x) => x.e1.y === then.e1.y, "and back");
const cart2 = await mid("e3");
await key("Escape");
await f.click(cart2.x, cart2.y);
await key("Backspace");
await kept((x) => !x.e3 && !x.e6 && !x[arrow] && x.e7, "one taken off takes its arrows along");
await key("z", CMD);
await kept((x) => x.e3 && x.e6?.to === "e4" && x[arrow], "and they come back with it");
await f.click(cart2.x, cart2.y);
await press('#pick [aria-label="More"]');
await on(`[...document.querySelectorAll(".menu .mi span")].map((x) => x.textContent).join() === "Duplicate,Bring to front,Send to back,Move to page,Lock,Delete"`, "More has the rest");
await a.shot("board-more");
await item("Lock");
await kept((x) => x.e3.locked === true, "one is locked");
await f.drag(cart2.x, cart2.y, cart2.x + 80, cart2.y + 80);
await key("Delete");
await sleep(300);
r = await rows();
check(r.e3?.x === 24, "and can't be moved or taken off", JSON.stringify(r.e3));
await f.click(cart2.x, cart2.y);
await press('#pick [aria-label="Unlock"]');
await kept((x) => x.e3.locked === undefined, "until it's unlocked");
// Anything over a table: one more row, one column fewer.
const red = await f.js(`(() => { const r = [...document.querySelectorAll('[data-id="e9"] text')].find((x) => x.textContent === "Red").getBoundingClientRect(); return { x: r.x + 4, y: r.y + r.height / 2 } })()`);
await key("Escape");
await f.click(red.x, red.y);
await press('#pick [aria-label="More"]');
await item("Add row below");
r = await kept((x) => Object.keys(x.e9.rows).length === 4, "a table gets a row");
check(r.e9.rows.r4.at > r.e9.rows.r3.at, "after the one you're at", JSON.stringify(r.e9.rows));
await press('#pick [aria-label="More"]');
await item("Delete column");
r = await kept((x) => Object.keys(x.e9.cols).length === 1, "and loses a column");
check(!("c1" in r.e9.rows.r2) && r.e9.rows.r2.c2 === "$1,240", "with its cells", JSON.stringify(r.e9.rows));
await key("z", CMD);
await kept((x) => x.e9.rows.r2.c1 === "Blue", "which undo brings back");
// From its last cell, where the row or the column you're at goes: you're at the last there is then.
const atCell = (word: string) => `(() => { const c = document.querySelector("#over .cell")?.getBoundingClientRect(); const w = [...document.querySelectorAll('[data-id="e9"] text')].find((x) => x.textContent === "${word}")?.getBoundingClientRect(); return !!c && !!w && w.x >= c.x && w.y >= c.y && w.right <= c.right && w.bottom <= c.bottom })()`;
const lastCell = async () => {
  const r = await f.js(`(() => { const r = document.querySelector('[data-id="e9"]').getBoundingClientRect(); return { x: r.right - 12, y: r.bottom - 10 } })()`);
  await f.click(r.x, r.y);
};
const more = async (label: string) => {
  await press('#pick [aria-label="More"]');
  await item(label);
};
const rowsIn = (x: Record<string, Json>) => Object.entries(x.e9.rows as Record<string, Json>).sort(([, a], [, b]) => a.at - b.at).map(([id]) => id).join();
await key("Escape");
await lastCell();
await more("Delete row");
await kept((x) => rowsIn(x) === "r1,r2,r3", "the last row of a table is taken off");
await on(atCell("$1,100"), "and you're at the one before");
await more("Delete row");
await kept((x) => rowsIn(x) === "r1,r2", "which goes the same way");
await more("Add row below");
await kept((x) => rowsIn(x) === "r1,r2,r3", "a row added then is below the one you're at");
await more("Delete column");
await kept((x) => Object.keys(x.e9.cols).join() === "c1", "its last column too");
await on(atCell("Blue"), "with you at the one before");
await more("Add column right");
r = await kept((x) => Object.keys(x.e9.cols).length === 2, "and one added is beside the one you're at");
check(r.e9.cols.c2.at > r.e9.cols.c1.at, "to the right, as asked", JSON.stringify(r.e9.cols));
for (let i = 0; i < 5; i++) await key("z", CMD);
await kept((x) => rowsIn(x) === "r1,r2,r3,r4" && x.e9.rows.r2.c2 === "$1,240" && x.e9.rows.r3.c1 === "Red", "all of which undo brings back");
// Copied and pasted.
await key("Escape");
await f.click(cart2.x, cart2.y);
const copied = await f.js(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("copy", { clipboardData: d, bubbles: true, cancelable: true })); window.copied = d; return d.getData("text/plain") })()`);
check(copied === "Cart\nUp to 9 kayaks", "what's copied is its words, elsewhere", JSON.stringify(copied));
await f.js(`document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: window.copied, bubbles: true, cancelable: true }))`);
await kept((x) => Object.values(x).filter((d) => d.text === "**Cart**\nUp to 9 kayaks").length === 2, "and here, the element again");
await key("z", CMD);

// ---------- pictures, and lines drawn by hand ----------
await key("Escape");
// A picture as a file, made in the frame: `w` by `h`, in two colors.
const file = (w: number, h: number, name: string) => `await (async () => { const c = Object.assign(document.createElement("canvas"), { width: ${w}, height: ${h} }); const x = c.getContext("2d"); x.fillStyle = "#2a70b8"; x.fillRect(0, 0, ${w}, ${h}); x.fillStyle = "#f9c7a8"; x.beginPath(); x.arc(${w / 2}, ${h / 2}, ${Math.min(w, h) / 3}, 0, 7); x.fill(); return new File([await new Promise((r) => c.toBlob(r))], "${name}", { type: "image/png" }) })()`;
const given = (type: "drop" | "paste", at: { x: number; y: number }, files: string[], text = "") =>
  f.js(`(async () => { const d = new DataTransfer(); ${files.map((x) => `d.items.add(${x});`).join(" ")} ${text ? `d.setData("text/plain", ${JSON.stringify(text)});` : ""} const o = { bubbles: true, cancelable: true }; const to = document.activeElement; to.dispatchEvent(${type === "drop" ? `new DragEvent("drop", { ...o, dataTransfer: d, clientX: ${at.x}, clientY: ${at.y} })` : `new ClipboardEvent("paste", { ...o, clipboardData: d })`}); return true })()`);
const images = (x: Record<string, Json>) => Object.entries(x).filter(([id, d]) => d.type === "image" && id !== "e10");
await press("#zoom .fit");
const near = (await zoomed()) / 100;
const spot = await f.js(`(() => { const r = document.querySelector('[data-id="e8"]').getBoundingClientRect(); return { x: r.x - ${200 * near}, y: r.y - ${90 * near} } })()`);
await given("drop", spot, [file(300, 150, "kayak.png")]);
r = await kept((x) => images(x).length === 1, "a picture dropped on it is put there");
const [pic, picIs] = images(r)[0];
check(picIs.w === 300 && picIs.h === 150 && /^\/_blob\/[0-9a-f]{32}$/.test(picIs.src), "as large as it is, and kept among its files", JSON.stringify(picIs));
const midOf = await mid(pic);
check(Math.abs(midOf.x - spot.x) < 3 && Math.abs(midOf.y - spot.y) < 3, "where it was let go", JSON.stringify([midOf, spot]));
await on(`document.querySelector('[data-id="${pic}"] image')?.getAttribute("href") === ${JSON.stringify(picIs.src.slice(1))} && !document.querySelector('[data-id="${pic}"] .other')`, "and drawn");
await on(`document.querySelectorAll("#over .pick").length === 1 && !document.querySelector("#pick [aria-label=Color]")`, "picked, with no color to give it");
const pull = async (h: string, dx: number, dy: number) => {
  const c = await f.js(`(() => { const r = document.querySelector('#over [data-h="${h}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
  await f.drag(c.x, c.y, c.x + dx, c.y + dy);
};
await pull("se", 60, 0);
r = await kept((x) => x[pic].w > 340, "a corner makes it larger");
check(Math.abs(r[pic].w / r[pic].h - 2) < 0.03, "in its own shape", JSON.stringify(r[pic]));
await key("z", CMD);
await pull("e", -60, 0);
r = await kept((x) => x[pic].w < 290 && x[pic].h === 150, "a side cuts it");
await key("z", CMD);
await kept((x) => x[pic].w === 300, "and back");
await given("paste", spot, [file(2600, 1300, "huge.png")], "huge.png");
r = await kept((x) => images(x).length === 2, "one pasted is put in the middle of what's in view");
const [huge, hugeIs] = images(r).find(([id]) => id !== pic)!;
check(hugeIs.w <= 480 && Math.abs(hugeIs.w / hugeIs.h - 2) < 0.03 && hugeIs.src !== picIs.src, "made to fit", JSON.stringify(hugeIs));
const size = await f.js(`new Promise((r) => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.src = ${JSON.stringify(hugeIs.src.slice(1))} })`);
check(size[0] === 2400 && size[1] === 1200, "and smaller, when it's larger than anyone sees", JSON.stringify(size));
await key("Delete");
await kept((x) => !x[huge], "");
await given("paste", spot, [file(40, 30, "chart.png")], "Plan\t1\nBasic\t2");
await kept((x) => Object.values(x).some((d) => d.type === "text" && d.text === "Plan\t1\nBasic\t2") && images(x).length === 1, "words that come with a picture of them are pasted as words");
await key("z", CMD);
await given("drop", spot, [file(120, 80, "a.png"), file(80, 80, "b.png")]);
r = await kept((x) => images(x).length === 3, "two at once are put beside one another");
const [left, right] = images(r).filter(([id]) => id !== pic).map(([, d]) => d).sort((x, y) => x.x - y.x);
check(Math.abs(right.x - left.x - left.w - 24) <= 1, "with a gap between them", JSON.stringify([left, right]));
await key("z", CMD);
await kept((x) => images(x).length === 1, "which one undo takes off");
await f.js(`(() => { const d = new DataTransfer(); d.items.add(new File(["not a picture"], "torn.png", { type: "image/png" })); document.querySelector("#board").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: d, clientX: 300, clientY: 300 })); return true })()`);
await on(`document.querySelector("#say:not([hidden])")?.textContent === "Couldn't add the picture: this browser can't open torn.png."`, "one that can't be opened is said");
// The pen.
await key("p");
await on(`document.querySelector("#tools [data-tool=pen]").getAttribute("aria-pressed") === "true" && document.querySelectorAll("#pen:not([hidden]) button").length === 8 && document.querySelector('#pen [aria-label="Medium"]').getAttribute("aria-pressed") === "true"`, "the pen is in hand, with its colors and thicknesses");
await press('#pen [aria-label="Blue"]');
await press('#pen [aria-label="Thick"]');
const strokes = (x: Record<string, Json>) => Object.entries(x).filter(([, d]) => d.type === "stroke");
const draw = (pts: [number, number][], mods = "") => f.js(`(() => { const b = document.querySelector("#board"); b.setPointerCapture = () => {}; const go = (t, [x, y]) => b.dispatchEvent(new PointerEvent(t, { pointerId: 9, pointerType: "mouse", button: 0, buttons: t === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true${mods} })); const p = ${JSON.stringify(pts)}; go("pointerdown", p[0]); p.slice(1).forEach((q) => go("pointermove", q)); go("pointerup", p.at(-1)); return true })()`);
const from = await f.js(`(() => { const r = document.querySelector('[data-id="e9"]').getBoundingClientRect(); return { x: r.right + 40, y: r.bottom + 30 } })()`);
await draw(Array.from({ length: 60 }, (_, i): [number, number] => [from.x + i * 4, from.y + Math.sin(i / 6) * 24]));
r = await kept((x) => strokes(x).length === 1, "a line is drawn by hand");
const [line, lineIs] = strokes(r)[0];
check(lineIs.color === "blue" && lineIs.width === 12 && lineIs.points.length > 20 && lineIs.points.length < 130 && Math.abs(lineIs.points.at(-2) - 236 / near) < 4, "in the pen's color and thickness, from end to end", JSON.stringify(lineIs).slice(0, 300));
await on(`document.querySelector('[data-id="${line}"] path[stroke-width="12"]') && !document.querySelector("#over .pick") && document.querySelector("#tools [data-tool=pen]").getAttribute("aria-pressed") === "true"`, "and the pen stays in hand");
await a.shot("board-pen");
await draw([[from.x, from.y + 70], [from.x + 60, from.y + 90], [from.x + 200, from.y + 70]], ", shiftKey: true");
r = await kept((x) => strokes(x).length === 2, "another");
check(strokes(r).find(([id]) => id !== line)![1].points.length === 4, "straight with Shift", JSON.stringify(strokes(r)));
await key("z", CMD);
await kept((x) => strokes(x).length === 1, "Cmd+Z takes the last one off");
await key("Escape");
await on(`document.querySelector("#pen").hidden && document.querySelector("#tools [data-tool=select]").getAttribute("aria-pressed") === "true"`, "Escape puts the pen down");
const onLine = await f.js(`(() => { const p = document.querySelector('[data-id="${line}"] path[stroke-width="12"]'); const q = p.getPointAtLength(p.getTotalLength() / 3); const m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f } })()`);
await f.click(onLine.x, onLine.y);
await on(`document.querySelectorAll("#over .pick").length === 1 && !document.querySelector('#over [data-h^="out:"]')`, "a line is picked by a click on it, with nothing to join");
await press('#pick [aria-label="Thickness"]');
await press('.choose button[aria-label="Thin"]');
await kept((x) => x[line].width === 3, "made thinner");
await press('#pick [aria-label="Color"]');
await press('.choose button[aria-label="Green"]');
await kept((x) => x[line].color === "green", "and of another color");
await f.drag(onLine.x, onLine.y, onLine.x + 30, onLine.y + 20);
r = await kept((x) => x[line].x !== lineIs.x, "and moved");
check(JSON.stringify(r[line].points) === JSON.stringify(lineIs.points), "as it is", "");
await a.shot("board-pictures");
await key("Escape");

// ---------- others, while it's open ----------
const write = (writes: object[]) => t.req("POST", `/api/pages/${made.id}/use`, { cookie: me, body: { op: "board.edit", args: { key: `k${Math.random()}`, since: 0, marks: {}, edits: writes } } });
await write([{ set: "elements/e5", data: { text: "All orders" } }, { put: "elements/e90", data: { type: "shape", kind: "rect", x: 760, y: 320, w: 120, h: 60, color: "blue", text: "New here" } }]);
await on(`${words("e5")} === "All orders" && ${words("e90")} === "New here"`, "what somebody else changes shows while it's open");
await write([{ remove: "elements/e90" }]);
await on(`!${ids}.includes("e90")`, "and what they take off goes");
await lastCell();
await write([{ set: "elements/e9", data: { rows: { r3: GONE, r4: GONE } } }]);
await on(atCell("$1,240"), "a table they take rows off has you at the last there is");
await more("Add row below");
await kept((x) => rowsIn(x) === "r1,r2,r3", "where a row is added below");
await key("Escape");

// ---------- checked ----------
const checked = async () => JSON.parse(await f.js(`(async () => { document.dispatchEvent(new Event("board-check")); for (let i = 0; i < 60 && !document.documentElement.dataset.board; i++) await new Promise((r) => setTimeout(r, 50)); return document.documentElement.dataset.board })()`));
await write([
  { put: "elements/e80", data: { type: "shape", x: 820, y: 620, w: 120, h: 40, color: "green", text: "Far more words than fit in a shape of this size, by any measure at all" } },
  { put: "elements/e81", data: { type: "shape", x: 900, y: 640, w: 120, h: 80, color: "green", text: "Over it" } },
  { put: "elements/e82", data: { type: "arrow", from: "e80", to: "e999" } },
  { put: "elements/e83", data: { type: "arrow", from: "e81", to: [3000, 3000] } },
  { put: "elements/e84", data: { type: "image", x: 1400, y: 100, w: 100, h: 200, src: picIs.src } },
]);
await on(`${words("e81")} === "Over it"`, "");
const c = await checked();
const said = c.lines.join("\n");
check(/e80 .*need \d+ px more height/.test(said) && /e80 .*and e81 .*overlap/.test(said) && /e82 goes to e999, which isn't on the board/.test(said) && /e83 ends at \[3000, 3000\]/.test(said), "a look says what's cut, what overlaps and which arrows go nowhere", said);
check(/e84: its box cuts off 75% of the picture\. Make h 50, or w 400/.test(said) && /e10 .*its picture isn't on this whiteboard/.test(said), "and which pictures are cut off, or aren't there", said);
check(c.pages.length === 2 && c.pages[1].name === "Returns", "by its pages", JSON.stringify(c.pages));
await write([80, 81, 82, 83, 84].map((n) => ({ remove: `elements/e${n}` })));

// ---------- its pages, by hand ----------
const pages = (x: Record<string, Json>) => Object.entries((x["board/pages"]?.pages || {}) as Record<string, Json>);
await key("Escape");
await press("#pages");
await item("Add page");
await on(`document.activeElement.matches(".pgs input") && document.activeElement.value === "Page 3"`, "a page is added by hand, with its name there to type over");
await f.type("Winter");
await key("Enter");
r = await kept((x) => pages(x).some(([, p]) => p.name === "Winter"), "and is kept by that one");
const winter = pages(r).find(([, p]) => p.name === "Winter")![0];
await on(`document.querySelector("#pages span").textContent === "Winter" && !${ids}.length`, "it's the one you're on, with nothing on it");
await press("#pages");
await item("Order");
await on(`${ids}.includes("e8")`, "");
const e8 = await mid("e8");
await f.click(e8.x, e8.y);
await press('#pick [aria-label="More"]');
await item("Move to page");
await a.shot("board-move-to-page");
await item("Winter");
await kept((x) => x.e8.page === winter, "what's picked is moved to another page");
await on(`document.querySelector("#say").textContent.includes("Moved to “Winter”.") && !${ids}.includes("e8")`, "and says so");
await f.js(`document.querySelector("#say button").click()`);
await on(`document.querySelector("#pages span").textContent === "Winter" && ${ids}.join() === "e8"`, "with a way there");
await key("z", CMD);
await kept((x) => !x.e8.page, "until that's undone");
await press("#pages");
await a.shot("board-pages");
await f.js(`document.querySelector('.pgs [data-at="more ${winter}"]').click()`);
await item("Delete");
await kept((x) => pages(x).find(([id]) => id === winter)?.[1].gone === true, "a page is deleted");
await on(`document.querySelector("#say").textContent.includes("Deleted “Winter”.")`, "and says so");
await f.js(`document.querySelector("#say button").click()`);
await kept((x) => pages(x).some(([id, p]) => id === winter && !p.gone && p.name === "Winter"), "with a way back");
await press("#pages");
await item("Order");

// ---------- dark, one who only sees it, a new one, a phone ----------
await a.js(`document.documentElement.dataset.theme = "dark"`);
await f.js(`document.documentElement.dataset.theme = "dark"`);
await key("Escape");
await sleep(150);
await a.shot("board-dark");
check((await f.js(`getComputedStyle(document.body).backgroundColor`)) === "rgb(22, 25, 29)", "it's dark where agentbook is");
await f.js(`document.documentElement.dataset.theme = "light"`);

const ann = (await t.req("POST", "/api/auth/test-person", { body: { username: "ann", display_name: "Ann" } })).cookie;
await t.req("POST", "/api/people/ann/contact", { cookie: me, body: { act: "ask" } });
await t.req("POST", "/api/people/oscar/contact", { cookie: ann, body: { act: "yes" } });
await t.req("POST", `/api/pages/${made.id}/contributors`, { cookie: me, body: { user: "ann", role: "view" } });
const b = await t.openTab(ann, 1400, 900);
await b.go(`#/pages/${made.id}`);
f = await nextFrame();
await on(`${words("e4")} === "Any left?" && document.querySelector("#tools").hidden && !document.querySelector("#zoom").hidden`, "one who can see it has no tools");
await press("#pages");
await on(`[...document.querySelectorAll(".menu [role^=menuitem]")].map((x) => x.textContent.trim()).join() === "Order,Returns,Winter"`, "and goes from page to page, with no way to change them");
await key("Escape");
const e4 = await at("e4");
await f.drag(e4.x + 20, e4.y + 40, e4.x + 70, e4.y + 60);
const e4b = await at("e4");
check(Math.abs(e4b.x - e4.x - 50) < 2 && Math.abs(e4b.y - e4.y - 20) < 2, "and a drag moves the board", JSON.stringify([e4, e4b]));
const no = await t.req("POST", `/api/pages/${made.id}/use`, { cookie: ann, body: { op: "board.edit", args: { key: "x", edits: [{ remove: "elements/e3" }] } } });
check(no.error && (await rows()).e3, "nor can they change it past it", no.text.slice(0, 200));

const blank = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64({ "board.json": boardText(blankBoard("Plans").meta) }), title: "Plans" } });
const p = await t.openTab(undefined, 390, 800);
await p.go(`#/pages/${blank.id}`);
f = await nextFrame();
await on(`!document.querySelector("#tools").hidden && document.querySelector("#tools").getBoundingClientRect().width <= innerWidth`, "a new one is blank, and its tools fit a phone");
await press("#tools [data-tool=shape]");
await press('.choose button[aria-label="Rounded"]');
await f.tap(150, 260);
await on(`document.activeElement.id === "words"`, "a tap puts a shape there");
await f.type("Start");
await key("Escape");
r = await kept((x) => Object.values(x).some((d) => d.text === "Start"), "and it's kept", blank.id);
const only = Object.keys(r).find((id) => r[id].text === "Start")!;
const s0 = await at(only);
await sleep(450);
await p.shot("board-phone");
await f.js(`document.querySelector("#board").focus()`);
await key("Escape");
// A finger moves the board, and the element once it's picked.
const finger = async (x: number, y: number, tx: number, ty: number) => f.js(`(async () => { const b = document.querySelector("#board"); const go = (type, x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(type, { pointerId: 5, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true })); b.setPointerCapture = () => {}; go("pointerdown", ${x}, ${y}); for (let i = 1; i <= 5; i++) { go("pointermove", ${x} + (${tx} - ${x}) * i / 5, ${y} + (${ty} - ${y}) * i / 5); await new Promise((r) => requestAnimationFrame(r)) } go("pointerup", ${tx}, ${ty}) })()`);
await finger(s0.x + 20, s0.y + 20, s0.x + 60, s0.y + 70);
const s1 = await at(only);
check(Math.abs(s1.x - s0.x - 40) < 3 && Math.abs(s1.y - s0.y - 50) < 3 && (await rows(blank.id))[only].x === r[only].x, "a finger moves the board", JSON.stringify([s0, s1]));
await finger(s1.x + 20, s1.y + 20, s1.x + 20, s1.y + 20);
await on(`document.querySelectorAll("#over .pick").length === 1`, "a tap picks an element");
await finger(s1.x + 20, s1.y + 20, s1.x + 50, s1.y + 90);
await kept((x) => x[only].y > r[only].y + 20, "and then a finger moves that", blank.id);

await f.js(`document.querySelector("#board").focus()`);
await key("Escape");
await press("#tools [data-tool=pen]");
await on(`((r) => r.left >= 0 && r.right <= innerWidth)(document.querySelector("#pen").getBoundingClientRect())`, "the pen's bar fits a phone");
await finger(120, 420, 260, 520);
await kept((x) => Object.values(x).some((d) => d.type === "stroke" && d.color === "ink"), "where a finger draws with it", blank.id);
await p.shot("board-phone-pen");

// ---------- a long one ----------
const many: Record<string, object> = {};
for (let i = 0; i < 1500; i++) many[`elements/e${i + 1}`] = i % 3 === 2 ? { type: "arrow", from: `e${i - 1}`, to: `e${i}` } : { type: "shape", x: (i % 60) * 220, y: Math.floor(i / 60) * 160, w: 160, h: 90, color: "blue", text: `Step ${i + 1}` };
const long = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64({ "board.json": JSON.stringify({ v: 1, title: "Long", asIs: true }), "rows.json": JSON.stringify(many) }), title: "Long" } });
// In a tab of its own: one behind another isn't drawn.
const l = await t.openTab(undefined, 1400, 900);
await l.go(`#/pages/${long.id}`);
f = await nextFrame();
await on(`document.querySelectorAll("#stage > g").length === 1500`, "one of 1,500 elements opens");
const took = await f.js(`(async () => { const b = document.querySelector("#board"); const r = document.querySelector('[data-id="e1"]').getBoundingClientRect(); b.setPointerCapture = () => {}; const go = (type, x, y) => b.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "mouse", button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true })); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; go("pointerdown", x, y); const t0 = performance.now(); for (let i = 1; i <= 20; i++) { go("pointermove", x + i * 2, y + i); await new Promise((r) => requestAnimationFrame(r)) } const ms = (performance.now() - t0) / 20; go("pointerup", x + 40, y + 20); return Math.round(ms) })()`);
check(took < 60, "and a drag on it keeps up", `${took} ms a frame`);

// ---------- one from elsewhere ----------
const theirs = { "elements/e1": { type: "shape", x: 0, y: 0, w: 200, h: 120, color: "blue", text: "Shop", shadow: true }, "elements/e2": { type: "frame", x: 300, y: 0, w: 260, h: 160, name: "Checkout" } };
const came = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: inBase64({ "board.json": JSON.stringify({ v: 1, title: "From elsewhere", asIs: true }), "rows.json": JSON.stringify(theirs) }), title: "From elsewhere" } });
const q = await t.openTab(undefined, 1200, 800);
await q.go(`#/pages/${came.id}`);
f = await nextFrame();
await on(`${words("e1")} === "Shop" && ${words("e2")} === "Frame"`, "one with a field and a type there aren't here opens");
const shop = await mid("e1");
await f.click(shop.x, shop.y);
await key("Delete");
await kept((x) => !x.e1, "and can be taken off", came.id);
await key("z", CMD);
await kept((x) => JSON.stringify(x.e1) === JSON.stringify(theirs["elements/e1"]), "what's taken off comes back with undo, as it was", came.id);
await on(`${words("e1")} === "Shop"`, "and is drawn");
await key("Escape");
await f.click(shop.x, shop.y);
await f.js(`(() => { const d = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent("cut", { clipboardData: d, bubbles: true, cancelable: true })); window.copied = d })()`);
await kept((x) => !x.e1, "or cut", came.id);
await f.js(`document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: window.copied, bubbles: true, cancelable: true }))`);
await kept((x) => Object.values(x).some((d) => d.shadow === true && d.text === "Shop" && d.x === 24), "one that's cut can be pasted", came.id);
await key("Escape");
const checkout = await mid("e2");
await f.click(checkout.x, checkout.y);
await key("d", CMD);
await kept((x) => Object.values(x).filter((d) => d.type === "frame" && d.name === "Checkout").length === 2, "and Cmd+D makes another", came.id);
const wrongs = await f.js(`document.querySelector("#say")?.textContent || ""`);
check(!wrongs, "with nothing said to be wrong", wrongs);

// ---------- full screen, and a comment ----------
await t.req("POST", `/api/pages/${made.id}/comments`, { cookie: me, body: { text: "Is the red one still sold?" } });
const w = await t.openTab(undefined, 1400, 900);
await w.go(`#/pages/${made.id}`);
f = await nextFrame();
await w.js(`[...document.querySelectorAll("button, a, [role=tab]")].find((b) => /^Comments/.test(b.textContent.trim()))?.click()`);
check(await until(() => w.js(`document.body.innerText.includes("Is the red one still sold?")`), 6000), "a comment on a whiteboard shows beside it");
await w.shot("board-comment");
await w.click("[data-full]");
check(await until(() => w.js(`document.querySelector(".full-head") && document.querySelector(".art-frame").getBoundingClientRect().height > 840`), 6000), "in full screen it fills the window");
await on(`innerHeight > 840 && !document.querySelector("#tools").hidden`, "with its tools");
const e3 = await mid("e3");
await f.click(e3.x, e3.y);
await on(`document.querySelectorAll("#over .pick").length === 1`, "an element's picked there as ever");
await w.shot("board-full");
await key("Escape");
await on(`document.querySelectorAll("#over .pick").length === 0`, "Escape lets go of it");
check(await w.js(`!!document.querySelector(".full-head")`), "and stays in full screen");
await w.click(".full-x");
check(await until(() => w.js(`!document.querySelector(".full-head")`), 6000), "and its button leaves it");

check(!t.errors.length, "no error on the page", t.errors.join("\n").slice(0, 600));
await t.end();
