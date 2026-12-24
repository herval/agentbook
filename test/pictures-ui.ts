#!/usr/bin/env node
// The feed as pictures, in a real browser (web/views/feed/Wall.tsx): one pin a post, whatever its post has, its cover a
// picture, what its agent drew, or its words; the rest of its pictures a click away; the wall as wide as the window has
// room for, and where it was after Back. And comments on a picture (thread/viewer-marks.tsx), written in the message box.
// Run: node test/pictures-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { banner, board, phone } from "./demo-shots.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("pictures-ui", 7640, 20);
const { req, cookie } = t;
const thread = async (name: string, title: string) => {
  await req("POST", "/api/hello", { body: { proc: `p-${name}`, label: name, agent: "Claude", session_id: `${name}-0001`, cwd: t.project, root: t.project } });
  await req("POST", `/api/procs/p-${name}/post`, { body: { title } });
};
const picture = (name: string, file: string, png: Buffer) => req("POST", `/api/procs/p-${name}/files`, { body: { name: file, title: file, content_base64: png.toString("base64") } });
const ends = async (name: string, text: string, shape?: object) => {
  if (shape) await req("POST", `/api/procs/p-${name}/shape`, { body: shape });
  await req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text } });
  await req("POST", `/api/procs/p-${name}/status`, { body: { state: "idle", turn: "end" } });
};

await req("POST", "/api/workspaces", { cookie, body: { folder: { path: t.project } } });
await thread("wren", "The board on every screen");
for (const [file, png] of [["one.png", banner()], ["two.png", board()], ["three.png", phone()]] as const) await picture("wren", file, png);
await ends("wren", "Three sizes, all fine.");
await thread("kite", "Faster checkout");
await ends("kite", "Down by half.", { compare: { kind: "numbers", numbers: [{ label: "p95", from: 820, to: 310, unit: "ms", better: "down" }] } });
await thread("lark", "Deploys this week");
await req("POST", "/api/procs/p-lark/attachments", { body: { key: "deploys", type: "table", title: "Deploys", data: { columns: ["Day", "Deploys"], rows: [["Mon", 4], ["Tue", 9]] } } });
await req("POST", "/api/procs/p-lark/status", { body: { state: "working" } });
await thread("heron", "Where the disk went");
await ends("heron", "Most of the disk is old logs.", { verdict: "done", line: "Logs take 80 GB of 120" });
const after = path.join(t.project, "after.png");
fs.writeFileSync(path.join(t.project, "before.png"), banner({ accent: "#c8402c" }));
fs.writeFileSync(after, banner({ accent: "#2f9e6e" }));
await thread("finch", "A calmer header");
await ends("finch", "The header is quieter.", { compare: { kind: "before_after", pictures: [{ picture: path.join(t.project, "before.png") }, { picture: after }] } });
await thread("dunlin", "Move the log sinks");
await req("POST", "/api/procs/p-dunlin/questions", { body: { title: "Apply the plan?", options: ["Apply", "Not yet"] } });
for (let i = 0; i < 24; i++) {
  await thread(`tern${i}`, `A thread to scroll past, number ${i}`);
  await ends(`tern${i}`, "Done.");
}

const tab = await t.openTab(cookie, 1440, 900);
await tab.go("#/");
await tab.js("localStorage.setItem('agentbook.feedView', 'pictures')");
await tab.go("#/");
const pin = (name: string) => `.pin[data-pin="thread:${name}-0001"]`;
const coverImage = (name: string) => `${pin(name)} .pin-open img`;
const has = (sel: string) => tab.js(`!!document.querySelector(${JSON.stringify(sel)})`) as Promise<boolean>;
const text = (sel: string) => tab.js(`document.querySelector(${JSON.stringify(sel)})?.innerText.replace(/\\s+/g, " ").trim() ?? null`) as Promise<string | null>;
await until(() => has(pin("wren")));

const keys = (await tab.js("[...document.querySelectorAll('.pin')].map((p) => p.dataset.pin)")) as string[];
check(new Set(keys).size === keys.length && keys.filter((k) => k.startsWith("thread:")).length >= 29, `one pin a post, with or without pictures (${keys.length})`);
check((await tab.js(`document.querySelectorAll('${coverImage("wren")}').length`)) === 1, "a thread with three pictures shows one cover");
check((await tab.js(`document.querySelector('${coverImage("wren")}')?.alt`)) === "three.png", "the newest picture is the cover");
check((await text(`${pin("wren")} .pin-more`)) === "3", "with how many there are");
check(/310/.test(String(await text(`${pin("kite")} .pin-made`))), "numbers that moved are a cover");
const over = (await tab.js(`(() => { const p = document.querySelector('${pin("lark")}'); const c = p.querySelector('.chip').getBoundingClientRect(), m = p.querySelector('.pin-made').getBoundingClientRect(); return { chip: p.querySelector('.chip').innerText, clear: c.bottom <= m.top }; })()`)) as { chip: string; clear: boolean };
check(over.chip === "Running" && over.clear, `a chip doesn't cover what's drawn (${JSON.stringify(over)})`);
const words = await text(`${pin("heron")} .pin-words`);
check(/Where the disk went/.test(String(words)) && /Logs take 80 GB of 120/.test(String(words)), `one with nothing to show is its title and what it came to (${words})`);
check((await text(`${pin("heron")} .pin-words small`)) === "app", "under its workspace's name");
check(/after\.png/.test(decodeURIComponent(String(await tab.js(`document.querySelector('${coverImage("finch")}')?.src`)))), "a before and after shows the after");
check((await text(`${pin("dunlin")} .chip`)) === "Needs you", "one that asks you says so");

const wall = (await tab.js("(() => { const r = document.querySelector('.wall').getBoundingClientRect(); const rail = document.querySelector('.feed-shell > .rail'); return { cols: document.querySelectorAll('.wall-col').length, right: r.right, rail: !!rail && getComputedStyle(rail).display !== 'none', wide: document.documentElement.scrollWidth }; })()")) as { cols: number; right: number; rail: boolean; wide: number };
check(wall.cols === 4 && !wall.rail && wall.right > 1400 && wall.wide <= 1440, `four columns to the window's edge, without the right column (${JSON.stringify(wall)})`);
const tops = (await tab.js("[...document.querySelectorAll('.wall-col')].map((c) => Math.round(c.firstElementChild.getBoundingClientRect().top))")) as number[];
check(new Set(tops).size === 1, `the newest go across the top (${tops})`);
await tab.shot("pictures-desktop");

// The rest of its pictures, then its thread, and back to where the wall was.
await tab.click(`${pin("wren")} .pin-more`);
check(!!(await until(() => has(".viewer img"), 5000)), "the count opens its pictures in the viewer");
await tab.key("Escape");
await until(async () => !(await has(".viewer img")), 5000);
await tab.js(`document.querySelector('${pin("wren")}').scrollIntoView({ block: "center" })`);
await sleep(400);
const y = Number(await tab.js("scrollY"));
check(y > 300, `(scrolled down to it: ${y})`);
await tab.click(`${pin("wren")} .pin-open`);
check(!!(await until(async () => /wren-0001/.test(String(await tab.js("location.hash"))), 5000)), "a click on a cover opens its thread");
await sleep(600);
await tab.js("history.back()");
await until(() => has(pin("wren")));
check(!!(await until(async () => Math.abs(Number(await tab.js("scrollY")) - y) < 40, 5000)), `Back is where it was (${y}, now ${await tab.js("scrollY")})`);

// Archived from its corner, its pin goes and the rest stay in their columns.
const colOf = (name: string) => tab.js(`[...document.querySelectorAll('.wall-col')].findIndex((c) => c.querySelector('${pin(name)}'))`);
const was = [await colOf("wren"), await colOf("heron")];
await tab.js(`document.querySelector('${pin("kite")} .pin-x').click()`);
check(!!(await until(async () => !(await has(pin("kite"))), 8000)), "Archive takes a pin off the wall");
check(JSON.stringify([await colOf("wren"), await colOf("heron")]) === JSON.stringify(was), "and the others stay where they were");

const small = await t.openTab(cookie, 390, 844);
await small.go("#/");
await until(() => small.js("document.querySelectorAll('.pin').length > 5"));
const fits = (await small.js("({ cols: document.querySelectorAll('.wall-col').length, wide: document.documentElement.scrollWidth })")) as { cols: number; wide: number };
check(fits.cols === 2 && fits.wide <= 390, `two columns on a phone, no wider than the screen (${JSON.stringify(fits)})`);
await small.shot("pictures-phone");

// Comments on a picture of a thread, each written in the message box beside its spot.
type Tab = typeof tab;
const BOX = ".mark-pop ab-box";
const openPicture = async (on: Tab, file: string) => {
  await on.go("#/threads/wren-0001");
  const link = `[...document.querySelectorAll("a[data-file]")].find((a) => a.dataset.name === ${JSON.stringify(file)})`;
  await until(() => on.js(`!!${link}`));
  await sleep(400);
  await on.js(`${link}.click()`);
  await until(() => on.js(`!!document.querySelector(".marks-pic img")?.naturalWidth`), 8000);
  await sleep(300);
};
const spot = async (on: Tab, x: number, y: number) => {
  const at = (await on.js(`(() => { const r = document.querySelector(".marks-pic img").getBoundingClientRect(); return [r.x + r.width * ${x}, r.y + r.height * ${y}]; })()`)) as [number, number];
  await on.clickAt(...at);
  await sleep(250);
};
interface Marking { viewer: string | null; focus: boolean; box: string | null; chips: string[] }
const marking = (on: Tab) => on.js(`({ viewer: document.querySelector("dialog.viewer[open] .viewer-t small")?.textContent ?? null, focus: document.activeElement === document.querySelector("${BOX}"), box: document.querySelector("${BOX}")?.value ?? null, chips: [...document.querySelectorAll(".marks-chip span")].map((c) => c.textContent) })`) as Promise<Marking>;
await openPicture(tab, "two.png");
const opened = await marking(tab);
await spot(tab, 0.3, 0.4);
let at = await marking(tab);
check(at.box === "" && at.focus && !!at.viewer, "a click on a picture opens the message box beside that spot, ready to type in", JSON.stringify(at));
await tab.type("Too tight here");
await tab.key("ArrowLeft");
await tab.key("ArrowRight");
at = await marking(tab);
check(at.viewer === opened.viewer && at.box === "Too tight here", "the arrow keys move in the words, not to the next picture", JSON.stringify([opened, at]));
await tab.type(" @hero");
const list = await until(() => tab.js(`(() => { const e = document.querySelector(".mention-pop"); if (!e?.querySelector(".mp-row")) return null; const r = e.querySelector(".mp-row").getBoundingClientRect(); return { over: e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)), says: e.innerText }; })()`), 5000) as { over: boolean; says: string } | null;
check(!!list?.over && /Where the disk went/.test(list.says), "@ lists your threads over the picture", JSON.stringify(list));
await tab.key("Escape");
at = await marking(tab);
check(!(await has(".mention-pop")) && !!at.viewer && at.box === "Too tight here @hero", "Esc closes the list alone", JSON.stringify(at));
await tab.js(`(() => { const b = document.querySelector("${BOX}"); b.value = "Too tight here"; b.dispatchEvent(new Event("input", { bubbles: true })); })()`);
await tab.key("Enter");
at = await marking(tab);
check(at.box === null && !!at.viewer && at.chips.join() === "Too tight here", "Enter adds the comment and sends nothing", JSON.stringify(at));
await spot(tab, 0.8, 0.8);
await tab.key("Escape");
at = await marking(tab);
check(at.box === null && !!at.viewer && at.chips.length === 1, "Esc on an empty box takes the mark off, and the picture stays open", JSON.stringify(at));
await tab.click(".marks-chip");
at = await marking(tab);
const halves = (await tab.js(`[...document.querySelectorAll(".mark-pop .text-acts .btn")].map((b) => { const r = b.getBoundingClientRect(); return [b.innerText.trim(), Math.round(r.top), Math.round(r.width)]; })`)) as [string, number, number][];
check(at.box === "Too tight here" && at.focus && halves.map((b) => b[0]).join() === "Remove,Save" && halves[0][1] === halves[1][1] && Math.abs(halves[0][2] - halves[1][2]) <= 1, "back on a comment: the words, with Remove and Save half the line each", JSON.stringify([at, halves]));
await tab.shot("picture-comment");
await tab.key("Enter");
await spot(tab, 0.6, 0.7);
await tab.type("And wider");
await tab.key("Enter", process.platform === "darwin" ? 4 : 2); // ⌘, or Ctrl off a Mac (MsgBox)
const sent = async () => (await req("GET", "/api/sessions/wren-0001", { cookie })).messages?.filter((m: { from: string }) => m.from === "human").at(-1);
const got = await until(sent, 8000);
check(/1\. \(30% across, 40% down\) Too tight here\n2\. \(60% across, 70% down\) And wider/.test(String(got?.text)) && got?.files?.[0]?.name === "marked-two.png" && !!(await until(async () => !(await has("dialog.viewer[open]")), 5000)), "⌘Enter, or Ctrl+Enter off a Mac, sends them all in one message, with the marked picture", JSON.stringify(got)?.slice(0, 500));

// On a phone the box is inside the screen, wherever the spot is.
await openPicture(small, "three.png");
await spot(small, 0.9, 0.5);
const phoneBox = (await small.js(`(() => { const f = document.querySelector(".mark-pop"), r = f.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, high: innerHeight }; })()`)) as { left: number; right: number; top: number; bottom: number; high: number };
check(phoneBox.left >= 0 && phoneBox.right <= 390 && phoneBox.top >= 0 && phoneBox.bottom <= phoneBox.high, "on a phone the box fits the screen", JSON.stringify(phoneBox));
await small.type("Bigger");
await small.shot("picture-comment-phone");

// On an agent's page the same wall has its middle column's room.
await tab.go("#/agents/claude");
const there = await until(() => tab.js("(() => { const w = document.querySelector('.wall'); return w && w.querySelectorAll('.pin').length > 5 ? { cols: w.children.length, wide: document.documentElement.scrollWidth } : null; })()"), 8000);
check(!!there && (there as { cols: number }).cols >= 2 && (there as { wide: number }).wide <= 1440, `and on an agent's page (${JSON.stringify(there)})`);
await tab.shot("pictures-agent");
check(!t.errors.length, "no errors on the page", t.errors.join("\n"));
await t.end();
