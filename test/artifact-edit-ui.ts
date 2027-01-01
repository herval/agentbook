#!/usr/bin/env node
// An artifact changed by hand, in a real browser (web/components/pages/ArtEdit.tsx over @open-relics/react's editors): a
// page's words where they are, its files with how they'd look beside them, a canvas's screens, a deck's files and a design
// system's from Source,
// and one version for all of it when it's saved, with what an agent wrote meanwhile still there. What the server does with
// it is in test/artifact-edit.ts. Run: node test/artifact-edit-ui.ts   (needs Chrome: CHROME=<path>)

import fs from "node:fs";
import path from "node:path";
import { check, sleep, start, until } from "./harness-chrome.ts";

type Json = Record<string, any>;
type Tab = Awaited<ReturnType<Awaited<ReturnType<typeof start>>["openTab"]>>;
const t = await start("artifact-edit-ui", 7535, 20);
const { req, cookie } = t;
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const make = async (title: string, files: Record<string, string | Buffer>) => {
  const r = await req("POST", "/api/procs/box-1/artifacts", { body: { title, files: Object.fromEntries(Object.entries(files).map(([path, x]) => [path, b64(x)])) } });
  if (r.status !== 200) throw new Error(`${title}: ${r.text}`);
  return r.id as string;
};
const get = (id: string) => req("GET", `/api/pages/${id}`, { cookie });
const file = async (id: string, path: string) => (await req("GET", `/api/pages/${id}/files?path=${encodeURIComponent(path)}`, { cookie })).file?.text as string;
const agent = (id: string, edits: object[]) => req("POST", "/api/procs/box-1/artifacts", { body: { artifact: id, edits, summary: "An agent's" } });

const doc = (title: string, body: string, more = "") => `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="css/site.css"></head>
<body>
${body}
${more}</body>
</html>
`;
const site = {
  "index.html": doc("Harvest box", `<nav><a href="index.html">Home</a> <a href="about.html">About</a></nav>
<h1>Vegetables on Thursday</h1>
<p id="lead">Eight kinds, for two people.</p>
<img src="img/dot.png" alt="" width="40" height="40">
<p>Boxes left: <b id="left"></b></p>
<button id="add">Order</button>`, `<script src="app.js"></script>\n`),
  "about.html": doc("About", `<h1>Twelve farms</h1>\n<p>Since 2019.</p>\n<p>Open all year.</p>`),
  "css/site.css": "h1 { color: rgb(0, 128, 0); }\n",
  "app.js": `let n = 14;
const say = () => (document.getElementById("left").textContent = n);
say();
document.getElementById("add").onclick = () => (n--, say());
`,
  "img/dot.png": DOT,
};
const screen = (title: string, body: string) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="app.css"></head><body>${body}</body></html>
`;
const board = {
  boards: { "cart.html": { x: 0, y: 0, w: 390, h: 500, title: "Cart" }, "pay.html": { x: 470, y: 0, w: 390, h: 500, title: "Pay" } },
  notes: { why: { x: 940, y: 0, w: 300, text: "The total stays in view." } },
};
const canvas = {
  "canvas.json": `${JSON.stringify(board, null, 2)}\n`,
  "cart.html": screen("Cart", `<h1>Your cart</h1><p id="n"></p><script>document.getElementById("n").textContent = "Two " + "boxes"</script>`),
  "pay.html": screen("Pay", "<h1>Pay at the door</h1>"),
  "app.css": "body { margin: 20px; font: 18px system-ui; }\n",
};
// Every kind of note, in every color and size.
const HUES = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
const kinds = {
  boards: { "a.html": { x: 0, y: 0, w: 390, h: 300, title: "First" }, "b.html": { x: 470, y: 0, w: 390, h: 300, title: "Round", radius: 40 } },
  notes: Object.fromEntries(
    Object.entries<Record<string, unknown>>({
      title: { kind: "title1", y: -220, maxW: 2640 },
      sized: { kind: "title1", x: 1300, y: -220, size: 48, bold: true },
      named: { kind: "title1", x: 1900, y: -220, size: "xl", color: "blue", italic: true },
      narrow: { kind: "title1", y: -400, maxW: 700, text: "A long title that has to fit into a narrow row above all of them" },
      note: { y: 700, text: "Why: 4 in 10 left at the sign-in step." },
      wide: { x: 500, y: 700, w: 420, text: "Why: 4 in 10 left at the sign-in step, says the log." },
      lines: { x: 1000, y: 700, w: 300, text: "One line.\nThen another that is long enough to be broken over several lines, as people write.\n\nAnd one more." },
      large: { x: 1400, y: 700, w: 300, size: "l", bold: true, italic: true },
      tall: { x: 1800, y: 700, w: 300, h: 300 },
      numbers: { x: 2200, y: 700, w: 300, color: "#123456", fill: "#fedcba" },
      rect: { kind: "rect", y: 1100, w: 300, h: 160 },
      filled: { kind: "rect", x: 400, y: 1100, w: 300, h: 160, color: "blue", fill: "yellow" },
      oval: { kind: "oval", x: 800, y: 1100, w: 300, h: 160 },
      section: { kind: "section", x: -60, y: -60, w: 1000, h: 520 },
      ...Object.fromEntries(HUES.flatMap((hue, i) => [[`on ${hue}`, { x: i * 330, y: 1500, w: 300, fill: hue }], [`in ${hue}`, { x: i * 330, y: 1700, w: 300, color: hue }]])),
    }).map(([id, note]) => [id, { x: 0, text: `The ${id}`, ...note }]),
  ),
};
const deck = {
  "deck.json": JSON.stringify({ title: "Plan", order: ["cover", "plan"] }),
  "slides/cover.html": `<section id="cover"><h1>Harvest box</h1></section>\n`,
  "slides/plan.html": `<section id="plan"><h2>What's next</h2></section>\n`,
};

/* ---------- what somebody does ---------- */

const HEAD = ".pg-head .prof-acts";
const HELP = `
  window.still = () => document.querySelector(".or-still iframe")?.contentDocument;
  // Where words of the page that's edited are on the screen: scrolled to, and as far along them as "along" says.
  window.words = (text, along = 1) => {
    const frame = document.querySelector(".or-still iframe");
    const doc = frame?.contentDocument;
    if (!doc?.body) return null;
    const walk = doc.createTreeWalker(doc.body, 4);
    while (walk.nextNode()) {
      const i = walk.currentNode.data.indexOf(text);
      if (i < 0) continue;
      const range = doc.createRange();
      range.setStart(walk.currentNode, i);
      range.setEnd(walk.currentNode, i + text.length);
      walk.currentNode.parentElement.scrollIntoView({ block: "center" });
      const [box, by] = [range.getClientRects()[0], frame.getBoundingClientRect()];
      return [by.left + frame.clientLeft + box.left + box.width * along, by.top + frame.clientTop + box.top + box.height / 2];
    }
    return null;
  };
  window.button = (label, within = "body") => [...document.querySelectorAll(within + " button")].find((b) => (b.getAttribute("aria-label") || b.innerText).trim() === label);
  window.middle = (e) => { e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };`;
function hand(tab: Tab) {
  const press = async (label: string, within?: string) => {
    const at = await until(() => tab.js(`(() => { const b = button(${JSON.stringify(label)}${within ? `, ${JSON.stringify(within)}` : ""}); return b && !b.disabled ? middle(b) : null; })()`), 5000);
    if (!at) throw new Error(`no button "${label}": ${await tab.js(`[...document.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") || b.innerText).join(" | ")`)}`);
    await tab.clickAt(at[0], at[1]);
    await sleep(80);
  };
  // Edit, on its page: with the editor there.
  const edit = async (id: string, go = true) => {
    if (go) await tab.go(`#/pages/${id}`);
    await tab.js(HELP);
    await tab.click(".pg-edit");
    return until(() => tab.js(`!!document.querySelector(".art-ed .or-site")`), 10000);
  };
  // The caret after those words, and what's typed there.
  const type = async (after: string, text: string) => {
    const at = await until(() => tab.js(`words(${JSON.stringify(after)})`), 5000);
    if (!at) throw new Error(`"${after}" isn't on the page that's edited: ${await tab.js(`still()?.body?.innerText`)}`);
    await tab.clickAt(at[0], at[1]);
    await sleep(80);
    await tab.type(text);
    await sleep(80);
  };
  const open = async (path: string) => {
    await tab.js(`[...document.querySelectorAll(".or-names button")].find((b) => b.innerText.trim() === ${JSON.stringify(path)})?.click()`);
    return until(() => tab.js(`[...document.querySelectorAll(".or-names [data-on]")].some((b) => b.innerText.trim() === ${JSON.stringify(path)})`), 3000);
  };
  // In the file that's open: all of its text, or some more at the end.
  const write = async (text: string, all = false) => {
    await tab.js(`(() => { const e = document.querySelector(".or-type textarea"); e.focus(); ${all ? "e.select()" : "e.setSelectionRange(e.value.length, e.value.length)"}; })()`);
    await tab.type(text);
    await sleep(60);
  };
  const toast = () => tab.js(`document.querySelector(".toast")?.innerText || ""`);
  const says = async (what: RegExp, ms = 6000) => ((await until(async () => what.test(String(await toast())), ms)) ? "" : `said: ${await toast()}`);
  const save = async (what: RegExp) => (await tab.click(`${HEAD} .btn--dark`), says(what));
  const editing = () => tab.js(`!!document.querySelector(".art-ed")`);
  const words = () => tab.js(`still()?.body?.innerText || ""`);
  // ⌘Z and ⇧⌘Z in words, which a browser does by itself.
  const back = async (command: "undo" | "redo") => {
    const key = { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: command === "undo" ? 4 : 12 };
    await tab.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...key, commands: [command] });
    await tab.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    await sleep(100);
  };
  return { press, edit, type, open, write, toast, says, save, editing, words, back };
}
// A frame that shows an artifact's file, by its address; and one that says `what` to `js`, as one that's there may be about
// to give its place to the next, or not have drawn all of it yet.
const shown = (path: string, not: string[] = [], ms?: number) => t.frame(new RegExp(`/api/artifact/[\\da-f]{32}/${path.replace(/\./g, "\\.")}`), not, ms);
async function showing(path: string, js: string, what: (said: any) => boolean, ms = 8000) {
  let said: unknown;
  const f = await until(async () => {
    for (let not: string[] = []; ; ) {
      const f = await shown(path, not, not.length ? 100 : undefined);
      if (!f) return null;
      said = await f.js(js);
      if (what(said)) return f;
      not = [...not, f.id];
      if (not.length > 3) return null;
    }
  }, ms);
  return { f, said: f ? "" : String(said) };
}

try {
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice", display_name: "Alice" } })).cookie as string;
  await req("POST", "/api/people/oscar/contact", { cookie: alice, body: { act: "ask" } });
  await req("POST", "/api/people/alice/contact", { cookie, body: { act: "yes" } });
  const tab = await t.openTab(cookie, 1280, 1000);
  const by = hand(tab);

  /* ---------- a page: its words, its files, and how they'd look ---------- */

  const page = await make("Harvest box", site);
  await tab.go(`#/pages/${page}`);
  const saved = (await shown("index.html"))!;
  await until(() => saved.js(`document.getElementById("left")?.textContent === "14"`), 5000);
  await saved.js(`document.querySelector('a[href="about.html"]').click()`);
  await until(async () => /about\.html/.test(String(await saved.js("location.pathname"))), 5000);
  await sleep(300);
  check(await by.edit(page, false), "Edit opens a page's editor in the place of the page", String(await tab.js("document.body.innerText")).slice(0, 300));
  check(await until(async () => /Twelve farms/.test(await by.words()), 4000), "…at the page of it that was being read", await by.words());
  await tab.js(`document.querySelector(".or-bar .or-ui-turn, .or-bar [aria-haspopup]")?.click()`);
  await until(() => tab.js(`!!document.querySelector(".or-ui-pop button")`), 2000);
  await tab.js(`[...document.querySelectorAll(".or-ui-pop button")].find((b) => /index\\.html/.test(b.innerText)).click()`);
  check(await until(async () => /Vegetables on Thursday/.test(await by.words()), 4000), "another page of it is picked in the bar", await by.words());
  await by.type("Vegetables on Thursday", " morning");
  check(/Vegetables on Thursday morning/.test(await by.words()) && (await get(page)).version === 1, "words are typed where they are, and nothing's saved yet", await by.words());
  await by.back("undo");
  const undone = await by.words();
  await by.back("redo");
  check(/Thursday\n/.test(undone) && /Thursday morning/.test(await by.words()), "⌘Z takes them back, and ⇧⌘Z puts them there again", undone);
  await tab.shot("artifact-edit-page");

  await by.press("Files", ".or-bar");
  await by.open("css/site.css");
  await by.write("h1 { color: rgb(1, 2, 3); }\n");
  const look = await showing("index.html", `getComputedStyle(document.querySelector("h1")).color`, (color) => color === "rgb(1, 2, 3)");
  check(look.f, "beside its files is the page as it would be: a color as it's typed", look.said);
  check((await look.f?.js(`document.querySelector("h1").textContent`)) === "Vegetables on Thursday morning" && (await look.f?.js(`document.getElementById("left").textContent`)) === "14", "…with the words typed before, and its scripts at work", String(await look.f?.js("document.body.innerText")));
  check((await get(page)).version === 1 && !/morning/.test(await file(page, "index.html")), "…and still nothing is saved");
  check(await tab.js(`[...document.querySelectorAll(".or-names [data-off]")].map((x) => x.innerText).join() === "img/dot.png"`), "a picture is listed among the files, and isn't one to type in", String(await tab.js(`document.querySelector(".or-names")?.innerText`)));
  await tab.shot("artifact-edit-files");

  await by.press("Add a file", ".or-names");
  await until(() => tab.js(`!!document.querySelector(".or-ui-pop input")`), 2000);
  await tab.js(`document.querySelector(".or-ui-pop input").focus()`);
  await tab.type("img/dot.png");
  await tab.key("Enter");
  check(await until(() => tab.js(`/dot\\.png|already|text/i.test(document.querySelector(".or-ui-pop [role=alert]")?.innerText || "")`), 2000), "a new file can't take the name of one that's there", String(await tab.js(`document.querySelector(".or-ui-pop")?.innerText`)));
  await tab.js(`document.querySelector(".or-ui-pop input").select()`);
  await tab.type("notes/häuser.txt");
  await tab.key("Enter");
  check(/can't be called notes\/häuser\.txt/.test(await until(() => by.toast(), 3000) || "") || /can't be called/.test(String(await tab.js(`document.querySelector(".or-says, [role=status], [role=alert]")?.innerText`))), "a name agentbook wouldn't have is refused, and why is said", String(await tab.js(`document.querySelector(".art-ed").innerText`)).slice(0, 400));
  check(!(await tab.js(`/häuser/.test(document.querySelector(".or-names").innerText)`)), "…and it isn't there", String(await tab.js(`document.querySelector(".or-names").innerText`)));
  if (!(await tab.js(`!!document.querySelector(".or-ui-pop input")`))) await by.press("Add a file", ".or-names");
  await until(() => tab.js(`!!document.querySelector(".or-ui-pop input")`), 2000);
  await tab.js(`document.querySelector(".or-ui-pop input").select()`);
  await tab.type("js/more.js");
  await tab.key("Enter");
  check(await until(() => tab.js(`document.querySelector(".or-names [data-on]")?.innerText.trim() === "js/more.js"`), 3000), "a file is added, and open to type in", String(await tab.js(`document.querySelector(".or-names").innerText`)));
  await by.write("document.title = 'More';\n", true);
  await by.open("about.html");
  await by.press("Delete about.html", ".or-names");
  check(!(await tab.js(`/about/.test(document.querySelector(".or-names").innerText)`)), "and one is deleted");

  // Preview has the page alone, and what's done in it stays in it.
  await by.press("Preview", ".or-bar");
  const alone = await showing("index.html", "innerWidth", (width) => width > 1100);
  await alone.f?.js(`document.getElementById("add").click()`);
  check((await alone.f?.js(`document.getElementById("left").textContent`)) === "13" && (await tab.js(`!document.querySelector(".or-files")`)), "Preview shows the page alone, and its buttons work", alone.said || String(await alone.f?.js("document.body.innerText")));

  // ⌘S while something has only just been typed.
  await by.press("Files", ".or-bar");
  await by.open("app.js");
  await by.write("// the last line");
  await tab.key("s", 4);
  const v2 = await by.says(/^Saved as v2\.$/);
  const now = await get(page);
  check(!v2 && now.version === 2, "⌘S saves all of it as one version", v2);
  check(/Thursday morning/.test(await file(page, "index.html")) && /rgb\(1, 2, 3\)/.test(await file(page, "css/site.css")) && /the last line$/.test(await file(page, "app.js")) && /More/.test(await file(page, "js/more.js")) && !now.files["about.html"] && !!now.files["img/dot.png"], "…with each file as it was typed, the new one, and without the deleted one", JSON.stringify(Object.keys(now.files)));
  check((await file(page, "index.html")) === site["index.html"].replace("on Thursday<", "on Thursday morning<"), "…and of the page's own file nothing else is another way");
  check(now.history[0].hand === true && /index\.html/.test(now.history[0].summary), "Versions says it was by hand, and what changed", JSON.stringify(now.history[0]));
  await until(async () => !(await by.editing()), 3000);
  check((await showing("index.html", `document.title + document.getElementById("left").textContent + document.querySelector("h1").textContent`, (says) => says === "Harvest box14Vegetables on Thursday morning")).f, "then the page is there again, as saved");

  /* ---------- left, and come back to; thrown away ---------- */

  await by.edit(page, false);
  await until(async () => /Thursday morning/.test(await by.words()), 4000);
  await by.type("for two people", " or four");
  const other = await make("Other", { "index.html": doc("Other", "<h1>Another page</h1>") });
  await tab.js(`location.hash = "#/pages/${other}"`);
  await until(() => tab.js(`/Other/.test(document.querySelector(".pg-head")?.innerText || "") && !document.querySelector(".art-ed")`), 5000);
  const asks = await tab.js(`(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })()`);
  await tab.js(`location.hash = "#/pages/${page}"`);
  check(await until(async () => /two people or four/.test(await by.words()), 5000), "what's changed waits while another page is looked at", await by.words());
  check(asks === true, "…and closing the tab asks first");
  await by.press("Cancel", HEAD);
  check((await by.editing()) && (await tab.js(`!!button("Throw away what you changed")`)), "Cancel asks once when something was changed", String(await tab.js(`document.querySelector("${HEAD}")?.innerText`)));
  await by.press("Throw away what you changed", HEAD);
  check(await until(async () => !(await by.editing()), 3000), "then the page is as saved");
  check((await tab.js(`(() => { const e = new Event("beforeunload", { cancelable: true }); dispatchEvent(e); return e.defaultPrevented; })()`)) === false && (await get(page)).version === 2, "…with nothing kept, and nothing to ask about");
  await by.edit(page, false);
  await until(async () => /Thursday morning/.test(await by.words()), 4000);
  check(!/or four/.test(await by.words()), "…also not when it's edited again", await by.words());
  await by.press("Cancel", HEAD);
  check(await until(async () => !(await by.editing()), 3000), "with nothing changed, Cancel only leaves");

  /* ---------- an agent changes it meanwhile ---------- */

  await by.edit(page, false);
  await until(async () => /Thursday morning/.test(await by.words()), 4000);
  await by.type("Eight", " or nine");
  await agent(page, [{ file: "index.html", find: "for two people", replace: "for two or three" }, { file: "app.js", find: "let n = 14", replace: "let n = 20" }]);
  await until(() => tab.js(`!!button("Save as v4")`), 8000);
  await sleep(500);
  // In words that are typed in, what others changed shows once they're left: by a press on others, which are typed in then.
  await by.type("Vegetables on", " a");
  check(/Vegetables on a Thursday/.test(await by.words()) && /Eight or nine kinds, for two or three/.test(await by.words()), "what an agent saves meanwhile is there as it's edited, beside what's typed", await by.words());
  await agent(page, [{ file: "index.html", find: "<h1>Vegetables on Thursday morning</h1>", replace: "<h1>Fruit</h1>" }]);
  const said = await by.says(/^Somebody else changed the same words just then\. Theirs are kept\.$/, 8000);
  await tab.key("Escape");
  check(!said && /Fruit/.test(await by.words()), "where both changed the same words, theirs are kept, and that's said", `${said} ${await by.words()}`);
  const both = await by.save(/^Saved as v5\.$/);
  check(!both && /Eight or nine kinds, for two or three/.test(await file(page, "index.html")) && /let n = 20/.test(await file(page, "app.js")), "…and Save has both", both || (await file(page, "index.html")));

  /* ---------- a canvas ---------- */

  const plan = await make("Checkout", canvas);
  check(await by.edit(plan), "Edit opens a canvas's editor");
  const cart = await showing("cart.html", `document.getElementById("n")?.textContent`, (says) => says === "Two boxes");
  check(cart.f, "its screens are drawn by their own scripts", cart.said);
  await tab.shot("artifact-edit-canvas");
  const at = (path: string) => tab.js(`middle(document.querySelector('.or-plane > [data-path="canvas.json/${path}"]'))`);
  const mouse = (type: string, x: number, y: number, buttons: number) => tab.cdp("Input.dispatchMouseEvent", { type, x, y, button: buttons || type === "mouseReleased" ? "left" : "none", buttons, clickCount: type === "mouseMoved" ? 0 : 1, modifiers: 4 });
  const paths = await tab.js(`[...document.querySelectorAll(".or-plane > [data-path]")].map((e) => e.dataset.path).join(" ")`);
  const pay = await at("boards/pay.html");
  if (!pay) throw new Error(`no screen there: ${paths}`);
  await mouse("mouseMoved", pay[0], pay[1], 0);
  await mouse("mousePressed", pay[0], pay[1], 1);
  for (let i = 1; i <= 5; i++) await mouse("mouseMoved", pay[0], pay[1] + 12 * i, 1);
  await mouse("mouseReleased", pay[0], pay[1] + 60, 0);
  await sleep(200);
  // Its words, with that screen open alone.
  const [cx, cy] = await at("boards/cart.html");
  for (const clickCount of [1, 2]) for (const type of ["mousePressed", "mouseReleased"]) await tab.cdp("Input.dispatchMouseEvent", { type, x: cx, y: cy, button: "left", buttons: type === "mousePressed" ? 1 : 0, clickCount });
  check(await until(async () => /Your cart/.test(await by.words()), 5000), "two clicks open a screen, to type in", String(await tab.js(`document.querySelector(".art-ed").innerText`)).slice(0, 200));
  await by.type("Your cart", ", so far");
  await tab.shot("artifact-edit-screen");
  await by.press("All screens", ".or-bar");
  const cart2 = await showing("cart.html", `document.querySelector("h1")?.textContent`, (says) => says === "Your cart, so far");
  check(cart2.f && (await get(plan)).version === 1, "back on the canvas, that screen has the new words, and nothing is saved yet", cart2.said);
  const kept = await by.save(/^Saved as v2\.$/);
  const then = JSON.parse((await file(plan, "canvas.json")) || "{}");
  check(!kept && then.boards["pay.html"].y > 20 && then.boards["pay.html"].x === 470 && JSON.stringify({ ...then, boards: { ...then.boards, "pay.html": board.boards["pay.html"] } }) === JSON.stringify(board), "Save has where the screen was moved to, and the rest of canvas.json as it was", `${kept} ${JSON.stringify(then)}`);
  check((await file(plan, "cart.html")) === canvas["cart.html"].replace("Your cart", "Your cart, so far") && (await file(plan, "pay.html")) === canvas["pay.html"], "…and only the words that were typed are others");

  // The page has its notes as the editor does, which draws them by rules of its own (canvas-viewer.ts).
  const all = await make("Kinds", { "canvas.json": JSON.stringify(kinds), "a.html": screen("A", "<h1>A</h1>"), "b.html": screen("B", "<h1>B</h1>") });
  const looks = `(els) => Object.fromEntries(els.map((el) => {
    const { fontSize, fontWeight, fontStyle, backgroundColor, color, borderTopWidth, borderTopStyle } = getComputedStyle(el);
    return [el.textContent, { box: [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight], size: parseFloat(fontSize), is: [fontWeight, fontStyle, backgroundColor, borderTopWidth, borderTopStyle].join(), color }];
  }))`;
  for (const dark of [false, true]) {
    await tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    await tab.go("#/pages/" + all);
    const viewer = await showing("index.html", `document.querySelectorAll("[data-note]").length`, (n) => n === Object.keys(kinds.notes).length);
    const page = viewer.f && (await viewer.f.js(`(${looks})([...document.querySelectorAll("[data-note]")])`));
    await by.edit(all);
    await until(() => tab.js(`document.querySelectorAll(".or-plane > .or-annotation").length === ${Object.keys(kinds.notes).length}`), 5000);
    await sleep(300);
    const mine = await tab.js(`(${looks})([...document.querySelectorAll(".or-plane > .or-annotation")])`);
    const off = Object.entries<Record<string, any>>(kinds.notes).filter(([id, { text, color }]) => {
      const [a, b] = [page?.[text], mine?.[text]];
      // One that's made to fit: the page measures its letters, the editor goes by how wide letters are in most fonts. Those
      // of a Linux without others (DejaVu Sans) are a fifth wider.
      const by = id === "narrow" ? 0.25 : 0.01;
      const near = (x: number, y: number) => Math.abs(x - y) <= Math.max(1.5, by * x);
      return !a || !b || a.is !== b.is || (color && a.color !== b.color) || !near(a.size, b.size) || !a.box.every((x: number, i: number) => near(x, b.box[i]));
    });
    check(page && !off.length, `every kind of note on a canvas is the same in the editor${dark ? ", in the dark" : ""}`, off.map(([, { text }]) => `${text}: ${JSON.stringify(page?.[text])} ${JSON.stringify(mine?.[text])}`).join("\n"));
    await tab.shot(`artifact-edit-notes${dark ? "-dark" : ""}`);
    await by.press("Cancel", HEAD);
  }
  await tab.cdp("Emulation.setEmulatedMedia", { features: [] });

  /* ---------- files, from Source ---------- */

  const slides = await make("Plan", deck);
  await tab.go(`#/pages/${slides}/source`);
  await tab.js(HELP);
  const source = async (path: string) => {
    await until(() => tab.js(`!!document.querySelector(".art-file")`), 5000);
    await tab.js(`[...document.querySelectorAll(".art-file")].find((b) => b.querySelector("span").innerText === ${JSON.stringify(path)}).click()`);
    return until(() => tab.js(`document.querySelector(".art-text h3 > span")?.innerText === ${JSON.stringify(path)} && !!document.querySelector(".art-code")`), 5000);
  };
  await source("index.html");
  check(!(await tab.js(`!!document.querySelector(".art-edit-btn")`)), "Source has no Edit on the index.html that agentbook writes for a deck");
  await source("slides/plan.html");
  await tab.click(".art-edit-btn");
  check(await until(() => tab.js(`location.hash === "#/pages/${slides}" && document.querySelector(".or-names [data-on]")?.innerText.trim() === "slides/plan.html"`), 8000), "Edit on a deck's file in Source opens that file, on the deck's page", String(await tab.js("location.hash")));
  await by.write(`<section id="plan"><h2>What comes next</h2></section>\n`, true);
  const deep = "[document.body, ...[...document.querySelectorAll('*')].map((e) => e.shadowRoot).filter(Boolean)].map((e) => e.textContent).join(' ')";
  const drawn = await showing("index.html", deep, (says) => /What comes next/.test(says));
  check(drawn.f, "…with the deck beside it, as it would be", drawn.said.slice(0, 300));
  await tab.shot("artifact-edit-deck");

  // One the deck goes by isn't saved while it's wrong.
  await by.open("deck.json");
  await by.write("{ nope", true);
  await tab.key("s", 4);
  const wrong = await by.says(/^deck\.json isn't right yet: /);
  check(!wrong && (await get(slides)).version === 1 && (await by.editing()), "Save names a file that isn't right yet, and saves nothing", wrong);
  await by.write(deck["deck.json"].replace("Plan", "The plan"), true);
  const right = await by.save(/^Saved as v2\.$/);
  check(!right && JSON.parse(await file(slides, "deck.json")).title === "The plan" && /What comes next/.test(await file(slides, "slides/plan.html")), "once it's right, all of it is saved", right);

  // A design system's color, in its tokens: its page and its tokens.css are made from those.
  const root = path.join(import.meta.dirname, "relics", "design-system");
  const parts = (fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile() && p !== "index.html");
  const brand = Object.fromEntries(parts.map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p), "utf8")]));
  const harbor = await make("Harbor", brand);
  await tab.go(`#/pages/${harbor}/source`);
  await source("design.tokens.json");
  await tab.click(".art-edit-btn");
  await until(() => tab.js(`document.querySelector(".or-names [data-on]")?.innerText.trim() === "design.tokens.json"`), 8000);
  await by.write(brand["design.tokens.json"].replace("[1, 0.7216, 0.1098]", "[0.0706, 0.2039, 0.3373]").replace("#ffb81c", "#123456"), true);
  const blue = await showing("index.html", deep, (says) => /#123456/.test(says) && !/#ffb81c/.test(says));
  check(blue.f, "a color changed in a design system's tokens shows on its page beside them", String(blue.said).slice(0, 300));
  await tab.shot("artifact-edit-design");
  const dyed = await by.save(/^Saved as v2\.$/);
  check(!dyed && /#ffb81c/.test(brand["tokens.css"]) && /#123456/.test(await file(harbor, "tokens.css")) && !/#ffb81c/.test(await file(harbor, "tokens.css")), "…and its tokens.css has it once that's saved", dyed || (await file(harbor, "tokens.css")).slice(0, 300));

  /* ---------- its title, and a file too big for it ---------- */

  await by.edit(page);
  await until(async () => /Fruit/.test(await by.words()), 4000);
  await tab.js(`(() => { const e = document.querySelector(".pe-title"); e.focus(); e.select(); })()`);
  await tab.type("Harvest");
  const titled = await by.save(/^Saved as v6\.$/);
  check(!titled && (await get(page)).title === "Harvest", "its title is changed with it", titled);
  await by.edit(page, false);
  await until(async () => /Fruit/.test(await by.words()), 4000);
  const same = await by.save(/./);
  check(!(await by.editing()) && (await get(page)).version === 6, "with nothing changed, Save makes no version", same);
  const big = await make("Big", { "index.html": `<!doctype html><h1>Big</h1><!--${"x".repeat(3 * 1024 * 1024)}-->`, "a.css": "h1 { color: red }" });
  await tab.go(`#/pages/${big}`);
  await tab.js(HELP);
  await tab.click(".pg-edit");
  check(await until(() => tab.js(`/^index\\.html is 3 MB, and only files up to 2 MB can be edited here\\.$/.test(document.querySelector(".pg-body .art-wait")?.innerText || "")`), 5000), "a page too big to edit says so", String(await tab.js(`document.querySelector(".pg-body")?.innerText`)));

  /* ---------- who may ---------- */

  await req("POST", `/api/pages/${page}/contributors`, { cookie, body: { user: "alice", role: "view" } });
  const hers = await t.openTab(alice, 1280, 1000);
  const she = hand(hers);
  await hers.go(`#/pages/${page}`);
  await until(() => hers.js(`!!document.querySelector(".pg-head")`), 5000);
  await sleep(400);
  check(!(await hers.js(`!!document.querySelector(".pg-edit")`)), "somebody who may only look has no Edit");
  await req("POST", `/api/pages/${page}/contributors`, { cookie, body: { user: "alice", role: "edit" } });
  await hers.go(`#/pages/${page}`);
  await hers.js(HELP);
  await hers.click(".pg-edit");
  const asked = await until(() => hers.js(`document.querySelector(".pg-body .ask-open")?.innerText || (document.querySelector(".art-ed .or-site") ? "open" : "")`), 6000);
  if (asked !== "open") {
    check(!(await hers.js(`!!document.querySelector(".art-ed")`)), "in a browser that can't hold somebody else's page, its editor asks first too");
    await she.press("Open", ".ask-open");
  }
  check(await until(async () => /Fruit/.test(await she.words()), 8000), "an editor who's a contact edits it too", String(await hers.js(`document.querySelector(".pg-body")?.innerText`)).slice(0, 200));
  await she.type("Fruit", " and roots");
  const herSave = await she.save(/^Saved as v7\.$/);
  check(!herSave && /Fruit and roots/.test(await file(page, "index.html")), "…and saves it", herSave);

  /* ---------- a phone ---------- */

  const phone = await t.openTab(cookie, 390, 844);
  const touch = hand(phone);
  await touch.edit(plan);
  await sleep(500);
  const wide = await phone.js(`({ page: document.documentElement.scrollWidth, screen: innerWidth, frames: document.querySelectorAll(".or-plane iframe").length })`);
  check(wide?.page <= wide?.screen && wide?.frames === 0, "on a phone the editor fits, and runs none of a canvas's screens", JSON.stringify(wide));
  await phone.js(`document.querySelector(".art-ed").scrollIntoView()`);
  await phone.shot("artifact-edit-phone");
  check(!t.errors.length, "no error in the page", t.errors.join("\n"));
} catch (e) {
  check(false, "the checks ran to the end", String((e as Error)?.stack || e));
} finally {
  await t.end();
}
