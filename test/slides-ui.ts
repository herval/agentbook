#!/usr/bin/env node
// Slides in a browser (web/deck/): a deck paged through, presented, changed by hand (words, notes, which slides and in
// what order) and saved as versions, what someone else changed meanwhile, a comment on a slide, one that's only looked
// at, a phone, a PowerPoint file picked on the Artifacts page, and the one file it's taken home as.
// Run: node test/slides-ui.ts (needs Chrome: CHROME=<path>; AGENTBOOK_SHOT_DIR=<folder> keeps pictures)

import fs from "node:fs";
import path from "node:path";
import { bringIn } from "../plugin/shared/canvas.ts";
import { claudeFiles } from "./deck-sample.ts";
import { check, sleep, start, until } from "./harness-chrome.ts";
import type { Json } from "./harness-types.ts";
import { zipOf } from "./harness-zip.ts";
import { pptxParts } from "./pptx-sample.ts";

const t = await start("slides-ui", 5360, 10);
const me = t.cookie;
const got = bringIn(claudeFiles()) as Json;
const files = Object.fromEntries(Object.entries(got.files as Record<string, Uint8Array>).map(([p, b]) => [p, Buffer.from(b).toString("base64")]));
const { id } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files, title: got.title } });

const a = await t.openTab();
await a.go(`#/pages/${id}`);
// The newest of the tabs' frames: each is taken once.
const taken: string[] = [];
const nextFrame = async () => {
  const x = await t.frame(/api\/artifact/, taken);
  if (x) taken.push(x.id);
  return x!;
};
let f = await nextFrame();
const on = async (expr: string, label: string, ms = 6000) => {
  const v = await until(() => f.js(expr), ms);
  check(v, label, String(await f.js(`(() => { try { return JSON.stringify(${expr}) } catch (e) { return String(e) } })()`)));
  return v;
};
const at = "document.querySelector('#at').textContent";
const slide = "document.querySelector('#stage .sl').shadowRoot.querySelector('section')";
// A click on what's on the slide, where it is on the screen.
const press = async (sel: string, root = slide) => {
  const r = await f.js(`(() => { const e = ${root}.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 40), y: r.y + r.height / 2 } })()`);
  if (!r) return false;
  await f.click(r.x, r.y);
  await sleep(120);
  return true;
};
const tap = (label: string) => f.js(`(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || x.textContent.trim()) === ${JSON.stringify(label)}); b?.click(); return !!b })()`);
const key = (k: string, more = "") => f.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true ${more} }))`);
const page = () => t.req("GET", `/api/pages/${id}`, { cookie: me });
const fileAt = async (p: string) => {
  const { url } = await t.req("GET", `/api/pages/${id}/artifact`, { cookie: me });
  return (await t.req("GET", `${new URL(url, t.URL).pathname.replace(/[^/]*$/, "")}${p}`, { cookie: me })).text as string;
};

// ---------- paged through ----------
await on(`${at} === "1 / 6" && document.querySelectorAll("#strip .th").length === 7`, "a deck opens on its first slide, with each of its slides down the side");
await on(`document.documentElement.dataset.edition === "cutout" && getComputedStyle(document.querySelector("#acts .go")).borderTopLeftRadius === "2px"`, "the Slides toolbar uses Cutout");
await on(`getComputedStyle(${slide}.querySelector("h1")).fontSize !== "32px" && !document.querySelector("#acts [aria-label='Add slide']").hidden`, "drawn with what its slides share, for someone who can change them");
await a.shot("slides");
const coverPaint = `getComputedStyle(${slide}.querySelector("h1")).color`;
const stripPaint = `getComputedStyle(document.querySelector("#strip")).backgroundColor`;
const titleColor = await f.js(coverPaint), stripColor = await f.js(stripPaint);
await t.req("POST", "/api/me/prefs", { cookie: me, body: { theme: "getaway" } });
await on(`document.documentElement.dataset.edition === "getaway" && ${stripPaint} !== ${JSON.stringify(stripColor)} && ${coverPaint} === ${JSON.stringify(titleColor)}`, "a live theme switch changes the thumbnail rail and preserves the slide's title color");
await key("ArrowDown");
await on(`${at} === "2 / 6" && location.hash === "#routes" && ${slide}.querySelector("img").naturalWidth > 0`, "an arrow goes to the next, with its picture");
await a.js("scrollTo(0, 1e5)");
await f.js(`document.querySelector("#strip").scrollTop = 1e4`);
await on(`[...document.querySelectorAll("#strip .th")].filter((x) => !x.querySelector(".sl")).map((x) => x.dataset.id).join() === ""`, "the strip's are drawn as they're scrolled to");

// ---------- presented ----------
await f.js(`location.hash = "cover"`);
const wide = await f.js(`document.querySelector("#stage").offsetWidth`);
await tap("Present");
await on(`document.querySelector(".show") && document.querySelectorAll(".show .sl").length >= 1`, "Present fills the frame with the slide");
await a.shot("slides-present");
const shown = `(() => { const s = [...document.querySelectorAll(".show .sl")].at(-1)?.shadowRoot.querySelector("section"); return s ? { id: s.id, steps: s.querySelectorAll(".fragment.visible").length } : null })()`;
await key("ArrowRight");
await until(() => f.js(`${shown}?.id !== "cover"`), 3000);
const seen: string[] = [];
for (let i = 0; i < 14 && (await f.js("!!document.querySelector('.show')")); i++) {
  const s = await f.js(shown);
  seen.push(s ? `${s.id}${s.steps || ""}` : "end");
  await key("ArrowRight");
  await sleep(700);
}
check(/routes/.test(seen.join()) && /steps/.test(seen.join()) && !/spare/.test(seen.join()), "each press brings in the next step, then the next slide, and never one that's hidden", seen.join(" "));
check(seen.some((x) => /steps[1-9]/.test(x)), "a slide's steps come in one at a time", seen.join(" "));
await key("Escape");
await on("!document.querySelector('.show')", "Escape ends the show");
// The window leaves full screen a moment later, and the slide gets smaller with it: a click before that lands beside the words.
await on(`!document.fullscreenElement && document.querySelector("#stage").offsetWidth === ${wide}`, "and the slide is as large as it was");

// ---------- changed by hand ----------
await f.js(`location.hash = "cover"`);
await on(`${at} === "1 / 6"`, "back at the first");
const v0 = (await page()).version;
await press("h1");
await on(`${slide}.querySelector("h1").isContentEditable`, "a click in a slide's words puts the cursor there");
await f.js(`(() => { const h = ${slide}.querySelector("h1"); getSelection().selectAllChildren(h); document.execCommand("insertText", false, "Harbour ferry, at night"); h.blur(); })()`);
await on(`document.querySelector("#said").textContent === "Saved"`, "what's typed is saved a moment later", 12000);
check((await page()).version === v0 + 1 && /<h1[^>]*>Harbour ferry, at night<\/h1>/.test(await fileAt("slides/cover.html")), "as a version, in that slide's file", await fileAt("slides/cover.html"));
check(/<aside>/.test(await fileAt("slides/cover.html")), "with the rest of the slide as it was");
check((await f.js(at)) === "1 / 6" && !(await t.frame(/api\/artifact/, taken)), "and the deck wasn't opened anew for it");
await f.js(`(() => { const n = document.querySelector("#notes"); n.focus(); n.value = "Say it <slowly>"; n.dispatchEvent(new Event("input")); n.blur(); })()`);
await tap("Slide");
await on(`[...document.querySelectorAll(".pop .mi")].map((b) => b.textContent).join() === "Duplicate,Move later,Hide,Delete"`, "a slide's menu");
await a.shot("slides-menu");
await tap("Duplicate");
await on(`${at} === "2 / 7" && ${slide}.querySelector("h1").textContent === "Harbour ferry, at night"`, "Duplicate puts a copy after it");
const copy = await f.js("location.hash.slice(1)");
await tap("Slide");
await tap("Hide");
await on(`${at} === "Hidden / 6"`, "Hide keeps it out of the show");
await tap("Add slide");
await on(`${at} === "2 / 7" && getComputedStyle(${slide}.querySelector("h2"), "::before").content === '"Heading"'`, "Add slide puts a new one after that, which asks for a heading");
const fresh = await f.js("location.hash.slice(1)");
await on(`document.querySelector("#said").textContent === "Saved"`, "all of it saved", 12000);
let order = JSON.parse(await fileAt("deck.json")).order as string[];
check(order.slice(0, 4).join() === `cover,${copy},${fresh},routes` && /<section [^>]*hidden/.test(await fileAt(`slides/${copy}.html`)) && /<aside[^>]*>Say it &lt;slowly&gt;<\/aside>/.test(await fileAt("slides/cover.html")), "its order, the hidden one and the notes are in its files", `${order.join()} ${await fileAt(`slides/${copy}.html`)} ${await fileAt("slides/cover.html")}`);
// Dragged in the strip, with the mouse.
const spot = async (i: number) => f.js(`(() => { const r = document.querySelectorAll("#strip .th-b")[${i}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, h: r.height } })()`);
const [from, to] = [await spot(2), await spot(0)];
await f.js(`(() => { const b = document.querySelectorAll("#strip .th-b")[2]; const e = (t, y, to = window) => to.dispatchEvent(new PointerEvent(t, { clientX: ${from.x}, clientY: y, button: 0, bubbles: true })); e("pointerdown", ${from.y}, b); for (const y of [${from.y - 20}, ${to.y}, ${to.y - to.h}]) e("pointermove", y); e("pointerup", ${to.y - to.h}); b.click(); })()`);
await on(`document.querySelector("#strip .th").dataset.id === "${fresh}" && location.hash === "#${fresh}"`, "a slide dragged up the strip goes there");
await key("z", ", metaKey: true");
await on(`document.querySelectorAll("#strip .th")[2].dataset.id === "${fresh}"`, "undo takes that back");
await key("z", ", metaKey: true");
await key("z", ", metaKey: true");
await key("z", ", metaKey: true");
await on(`document.querySelectorAll("#strip .th").length === 7 && !document.querySelector('[data-id="${fresh}"]')`, "and what was before that, one at a time");
await key("z", ", metaKey: true, shiftKey: true");
await on(`document.querySelectorAll("#strip .th").length === 8`, "redo brings one back");
await key("z", ", metaKey: true");
await on(`document.querySelector("#said").textContent === "Saved"`, "saved as it is now", 12000);
order = JSON.parse(await fileAt("deck.json")).order;
check(order.length === 7 && !order.includes(fresh), "with the slides that went gone from its files", order.join());
// One in a layout, and a picture in the place that it has for one.
await tap("New slide with a layout");
await on(`[...document.querySelectorAll(".lay")].map((b) => b.lastElementChild.textContent).join() === "Title,Heading and text,Two columns,Text and picture,Picture and text,Full picture,Heading only,Blank"`, "a new slide may have a layout");
await a.shot("slides-layouts");
await f.js(`[...document.querySelectorAll(".lay")].find((b) => b.lastElementChild.textContent === "Text and picture").click()`);
await on(`document.querySelectorAll("#strip .th").length === 8 && ${slide}.querySelector("[data-or-box=picture]")`, "with a place for a picture in this one");
const laid = await f.js("location.hash.slice(1)");
await tap("Picture");
await f.js(`(async () => { const c = Object.assign(document.createElement("canvas"), { width: 40, height: 30 }); c.getContext("2d").fillRect(0, 0, 40, 30); const d = new DataTransfer(); d.items.add(new File([await new Promise((r) => c.toBlob(r))], "boat.png", { type: "image/png" })); const i = document.querySelector("#pictures"); i.files = d.files; i.dispatchEvent(new Event("change")); })()`);
await on(`${slide}.querySelector("img")?.naturalWidth === 40 && !${slide}.querySelector("[data-or-box=picture]")`, "where one that's picked is put, and shows");
await a.shot("slides-picture");
await on(`document.querySelector("#said").textContent === "Saved"`, "saved with it", 12000);
const boat = /<img src="(_blob\/[0-9a-f]{32}\.png)"/.exec(await fileAt(`slides/${laid}.html`))?.[1] || "";
const bytes = boat && Buffer.from(await (await fetch(new URL(boat, new URL((await t.req("GET", `/api/pages/${id}/artifact`, { cookie: me })).url as string, t.URL)))).arrayBuffer());
check(bytes && bytes.subarray(1, 4).toString() === "PNG" && bytes.readUInt32BE(16) === 40, "as a file of the deck's", `${boat} ${bytes && bytes.subarray(0, 40).toString("latin1")}`);
await tap("Slide");
await tap("Delete");
await on(`document.querySelectorAll("#strip .th").length === 7 && document.querySelector("#said").textContent === "Saved"`, "and deleted", 12000);
check(!(await fileAt(boat)).startsWith("\ufffdPNG"), "with its picture", (await fileAt(boat)).slice(0, 80));

// ---------- someone else's change meanwhile ----------
await f.js(`location.hash = "routes"`);
await on(`location.hash === "#routes" && ${slide}.id === "routes"`, "on to the second");
await press("h2");
await f.js(`(() => { getSelection().selectAllChildren(${slide}.querySelector("h2")); document.execCommand("insertText", false, "Mine"); })()`);
const now = await page();
const theirs = { ...files };
for (const p of Object.keys(theirs)) theirs[p] = Buffer.from(/\.(html|json|css)$/.test(p) ? await fileAt(p) : Buffer.from(files[p], "base64")).toString("base64");
theirs["slides/routes.html"] = Buffer.from(Buffer.from(theirs["slides/routes.html"], "base64").toString().replace(/(<h2[^>]*>)[^<]*/, "$1Theirs")).toString("base64");
const put = await t.req("POST", `/api/pages/${id}/files`, { cookie: me, body: { files: theirs } });
check(put.status === 200, "someone else writes the same slide", put.text);
await on(`/^Not saved: slide 2 changed on agentbook/.test(document.querySelector("#said").textContent)`, "a change over one that came meanwhile isn't saved, and says which slide", 12000);
check(/Theirs/.test(await fileAt("slides/routes.html")), "so theirs is still there");
await a.shot("slides-conflict");
await f.js(`${slide}.querySelector("h2").blur()`);
await tap("Load the new version");
f = await nextFrame();
await on(`${slide}.querySelector("h2").textContent === "Theirs"`, "and the new version opens, at the slide it was on", 10000);
check(now.version < (await page()).version, "as a version of its own");

// ---------- a comment on a slide ----------
await t.req("POST", `/api/pages/${id}/comments`, { cookie: me, body: { cid: "c1", mid: "m1", place: "flow", text: "Swap these two?" } });
await until(() => a.js(`document.body.innerText.includes("Swap these two?")`));
await a.shot("slides-comment");

// ---------- only looked at ----------
const guest = (await t.req("POST", "/api/auth/test-person", { body: { username: "ines", display_name: "Ines" } })).cookie as string;
await t.req("POST", "/api/people/ines/contact", { cookie: me, body: { act: "ask" } });
await t.req("POST", "/api/people/oscar/contact", { cookie: guest, body: { act: "yes" } });
const space = await t.req("POST", `/api/pages/${id}/contributors`, { cookie: me, body: { user: "ines", role: "view" } });
if (space.status === 200) {
  const g = await t.openTab(guest);
  await g.go(`#/pages/${id}`);
  const mine = f;
  const gf = await nextFrame();
  if (gf) {
    f = gf;
    await on(`${at} === "1 / 6"`, "someone who can only look pages through the same deck");
    await press("h1");
    check(await f.js(`document.querySelector("#acts [aria-label='Add slide']").hidden && !${slide}.querySelector("h1").isContentEditable`), "and has nothing to change");
    const tools = await f.js(`[...document.querySelectorAll("#acts button, #bar button")].filter((b) => b.offsetWidth).map((b) => b.getAttribute("aria-label") || b.textContent.trim()).join()`);
    check(!/Undo|Text|Picture|Layout|Slide$|slide with/.test(tools), "nor anything to change them with", tools);
    f = mine;
  } else check(false, "someone who can only look has the deck open");
} else check(false, "the deck is shared", space.text);

// ---------- printed ----------
await f.js("window.print = () => { window.printed = document.querySelectorAll('#pages .sl').length }");
await tap("Print or save as PDF");
await on("window.printed === 6", "a print has each slide that's shown, and no others");

// ---------- a phone ----------
const p = await t.openTab(me, 390, 844);
await p.go(`#/pages/${id}`);
f = await nextFrame();
await on(`document.documentElement.scrollWidth <= innerWidth && document.querySelectorAll("#strip .sl").length > 0 && getComputedStyle(document.querySelector("#main")).display === "none"`, "on a phone its slides are the page, as wide as the screen");
await p.shot("slides-phone");
await f.js("document.querySelectorAll('#strip .th-b')[1].click()");
await on(`${shown}?.id === "routes"`, "a tap presents from that one");
await p.shot("slides-phone-present");

// ---------- a PowerPoint file, picked ----------
const pptx = path.join(t.HOME, "Harbour.pptx");
fs.writeFileSync(pptx, zipOf(pptxParts()));
await a.go("#/pages");
await a.js(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Import")?.click()`);
await until(() => a.js(`!!document.querySelector("[data-import=file]")`), 3000);
await a.shot("slides-import");
// The chooser's answer, as if it were picked: the page makes its input as it's asked for.
await a.js(`(() => {
  const made = document.createElement.bind(document);
  document.createElement = (tag, ...more) => {
    const e = made(tag, ...more);
    if (tag === "input") e.click = () => {
      const all = new DataTransfer();
      all.items.add(new File([Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(pptx).toString("base64"))}), (c) => c.charCodeAt(0))], "Harbour.pptx"));
      e.files = all.files;
      window.accepts = e.accept;
      e.dispatchEvent(new Event("change"));
    };
    return e;
  };
  document.querySelector("[data-import=file]").click();
})()`);
check(/\.pptx/.test((await until(() => a.js("window.accepts"), 3000)) || ""), "Import takes a .pptx");
const there = await until(() => a.js(`/^#\\/pages\\/[0-9a-f-]{36}/.test(location.hash) && /harbour & ferries/i.test(document.querySelector('.prof-head h1')?.textContent)`), 10000);
check(there, "a PowerPoint file picked on Artifacts opens as slides", await a.js("location.hash"));
const pf = await nextFrame();
if (pf) {
  f = pf;
  await on(`${at} === "1 / 2" && ${slide}.querySelector("h2").textContent === "The plan"`, "with its own two, and the hidden one");
  await a.shot("slides-pptx");
}

// ---------- one that says less than the format asks ----------
const loose: Record<string, string> = {
  "deck.json": '{ "title": "Loose", "order": ["a", "b", "a"], "size": "4 : 3" }',
  "deck.css": "h1{color:#a00}.big h1{font-size:90px}body section h1{font-size:50px}",
  "slides/a.html": '<section class="big"><h1>No id</h1><p style="margin-top:20px">And a second line</p></section>',
  "slides/b.html": '<!-- As sent. -->\n<section id="other"><h1>Another id</h1><img alt="" src="../media/dot.svg" data-crop="2 0% 0%" style="width:200px;height:100px"></section>',
  "media/dot.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#14606b"/></svg>',
};
const { id: other } = await t.req("POST", "/api/pages/artifact", { cookie: me, body: { files: Object.fromEntries(Object.entries(loose).map(([p, s]) => [p, Buffer.from(s).toString("base64")])), title: "Loose" } });
const asKept = async (p: string) => (await t.req("GET", `/api/pages/${other}/files?path=${encodeURIComponent(p)}`, { cookie: me })).file?.text as string;
await a.cdp("Page.bringToFront");
await a.go(`#/pages/${other}`);
const lf = await nextFrame();
if (lf) {
  f = lf;
  await on(`${at} === "1 / 2" && document.querySelector("#stage .sl").offsetWidth === 1440 && getComputedStyle(${slide}.querySelector("h1")).fontSize === "90px"`, "a deck with a slide twice in its order, and slides with no id of theirs, opens all the same");
  await key("ArrowDown");
  await on(`${at} === "2 / 2" && ${slide}.querySelector("img").naturalWidth === 40 && getComputedStyle(${slide}.querySelector("img")).objectViewBox.startsWith("inset(0% 50% 50% 0%")`, "with a picture by its path from the slide's own folder, cut as it says");
  await on(`!document.querySelector("#acts [aria-label='Add slide']").hidden`, "to change by hand");
  await press("h1");
  await f.js(`(() => { const h = ${slide}.querySelector("h1"); getSelection().selectAllChildren(h); document.execCommand("insertText", false, "Mine"); h.blur(); })()`);
  await on(`document.querySelector("#said").textContent === "Saved"`, "a word changed is saved", 12000);
  check((await asKept("deck.json")) === loose["deck.json"] && (await asKept("slides/a.html")) === loose["slides/a.html"], "and the files nobody changed are as they were sent", `${await asKept("deck.json")} ${await asKept("slides/a.html")}`);
  check((await asKept("slides/b.html")) === loose["slides/b.html"].replace('id="other"', 'id="b"').replace("Another id", "Mine"), "the one that was changed has its own id now, and all else in it as sent", await asKept("slides/b.html"));
}

// ---------- in one file ----------
const alone = path.join(t.HOME, "alone.html");
const one = await t.req("GET", `/api/pages/${id}/download`, { cookie: me });
fs.writeFileSync(alone, one.text);
const o = await t.openTab(`other=${Date.now()}`);
await o.cdp("Page.navigate", { url: `file://${alone}` });
check(await until(() => o.js(`document.querySelector("#at")?.textContent === "1 / 6" && document.querySelector("#acts [aria-label='Add slide']").hidden`), 6000), "taken home, it opens from a disk, to look at and present");
await o.js(`location.hash = "routes"`);
check(await until(() => o.js(`document.querySelector('#stage .sl').shadowRoot.querySelector('img').naturalWidth > 0`), 4000), "with its pictures in it");

check(!t.errors.length, "no page had an error", t.errors.join("\n"));
await t.end();
