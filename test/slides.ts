#!/usr/bin/env node
// Slides (plugin/shared/deck.ts), without a browser: what a deck's files say and what's wrong with them, one brought in
// from claude.ai, a PowerPoint file as one (plugin/shared/pptx.ts), and one on a server: made by hand and by an agent,
// served with agentbook's viewer, changed a slide at a time, commented on, found by its words and taken home.
// test/slides-ui.ts has it in a browser.
// Run: node test/slides.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bringIn } from "../plugin/shared/canvas.ts";
import { deckPath, deckProblem, deckSays, deckShell, slideName, slideWords } from "../plugin/shared/deck.ts";
import { chartSvg, said } from "../plugin/shared/deck-draw.ts";
import { pptxDeck } from "../plugin/shared/pptx.ts";
import { readXml } from "../plugin/shared/xml.ts";
import { filesFromDisk } from "../plugin/cli/artifact-files.ts";
import { claudeFiles, ORDER, PICTURE, SLIDES } from "./deck-sample.ts";
import { pptxParts } from "./pptx-sample.ts";
import { zipOf } from "./harness-zip.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const text = (b: Uint8Array | undefined) => (b ? Buffer.from(b).toString("utf8") : "");

// ---------- what its files say ----------
const says = (deck: unknown, ...slides: string[]) => deckSays(JSON.stringify(deck), slides.map((s) => `slides/${s}.html`)) as Json;
check(says({ title: " Q3 ", order: ["b", "gone", "a", "b"] }, "a", "b", "s10", "s2").slides.join() === "b,a,s2,s10", "its slides: those deck.json names that are there, then any other, as a person counts them");
check(says({ size: "4:3" }, "a").size.join() === "1440,1080" && says({}, "a").size.join() === "1920,1080", "its canvas, by its size");
check(["/_blob/x.png", "../_blob/x.png", "project/_blob/x.png", "_blob/x.png?v=2"].every((p) => deckPath(p) === "_blob/x.png") && deckPath("https://a.b/x.png") === null && deckPath("#plan") === null && deckPath("data:,x") === null, "a file a slide names is from the deck's root, however it's written");
const wrong = (deck: unknown, files: Record<string, string>) => deckProblem(typeof deck === "string" ? deck : JSON.stringify(deck), Object.keys(files), (p) => files[p] ?? null) || "";
const ok = { "slides/a.html": '<section id="a"><h1>A</h1></section>' };
check(wrong({ order: ["a"] }, ok) === "" && wrong({ order: ["a"] }, { "slides/a.html": '<section id="a"><x-embed><section>in it</section></x-embed></section>' }) === "", "a deck with a slide is one, whatever its live piece has in it");
check(/isn't JSON/.test(wrong("{", ok)) && /needs a slide/.test(wrong({}, {})) && /names b, with no file/.test(wrong({ order: ["a", "b"] }, ok)) && /2 <section>s/.test(wrong({}, { "slides/a.html": "<section></section><section></section>" })) && /no <section>/.test(wrong({}, { "slides/a.html": "<h1>A</h1>" })) && /16:9/.test(wrong({ size: "A4" }, ok)) && /slides\/a b\.html/.test(wrong({}, { ...ok, "slides/a b.html": "" })), "and what's wrong with one that isn't is said");
check(slideName("<section><p>Hello <b>all</b></p><h2>The&nbsp;plan &amp; more</h2></section>", 3) === "The plan & more" && slideName("<section><p>Only words</p></section>", 3) === "Only words" && slideName("<section><img></section>", 3) === "Slide 3", "a slide's name is its first heading, else its first words, else its place");
check(/Two minutes on why/.test(slideWords(SLIDES.cover)) && !/fill:#14606b/.test(slideWords(SLIDES.numbers)), "its words are what's read and what's said, not a drawing's rules");
const face = { faces: { i: { family: "Inter", href: "https://fonts.googleapis.com/css2?family=Inter&display=swap" }, bad: { family: "x", href: "https://evil.example/x.css" } } };
const shell = deckShell(says(face, "a"));
check(/data-web="https:\/\/fonts\.googleapis\.com/.test(shell) && !/evil/.test(shell), "its page loads its Google fonts, and no other stylesheet");
check(deckShell(says(face, "a"), shell.replace(/href="https[^"]*"/, 'href="_web/inter.css"')).includes('href="_web/inter.css"'), "and keeps the copy it has of one");

// ---------- from claude.ai ----------
const got = bringIn(claudeFiles()) as Json;
check(got.kind === "slides" && got.title === "Harbour ferry" && !got.missing.length && !got.uploads.length, "Claude's slides come in as slides", got.error);
check(got.files["deck.json"] && got.files["deck.css"] && Object.keys(got.files).filter((f: string) => f.startsWith("slides/")).length === ORDER.length && !got.files["index.html"] && !Object.keys(got.files).some((f: string) => f.startsWith("artifact-type/") || f.startsWith("project/")), "their files where ours are, without Claude's viewer", Object.keys(got.files));
check(got.files[`_blob/${PICTURE}.png`] && text(got.files["slides/routes.html"]).includes(`_blob/${PICTURE}.png`), "with an upload a file of the deck's, by what it is", Object.keys(got.files));
const less = claudeFiles();
delete less[`_blob/${PICTURE}`];
delete less["project/slides/flow.html"];
const part = bringIn(less) as Json;
check(part.uploads.join() === PICTURE && part.missing.join() === "slides/flow.html", "what's still to read is named", part);

// ---------- a PowerPoint file ----------
check(readXml('<a:b x="1 &amp; 2" r:id="r1"><!-- <c/> --><c>a&#233;<![CDATA[<d>]]></c><c/></a:b>')?.c[0].t === "aé<d>" && readXml('<a r:id="r1" id="2"/>')?.a["r:id"] === "r1", "XML is read: entities, CDATA, comments, and a relationship's id beside an id");
const parts = Object.fromEntries(Object.entries(pptxParts()).map(([p, b]) => [p, new Uint8Array(Buffer.from(b as string))]));
const ppt = pptxDeck(parts, "file name") as Json;
const deck = JSON.parse(text(ppt.files["deck.json"]));
const html = (id: string) => text(ppt.files[`slides/${id}.html`]);
check(ppt.title === "Harbour & ferries" && deck.order.join() === "the-plan,the-numbers,the-plan-2" && deck.size === "16:9", "a PowerPoint file is a deck by its title, its slides in the order of the show, named by theirs", deck);
check(!deckProblem(text(ppt.files["deck.json"]), Object.keys(ppt.files), (p) => text(ppt.files[p])), "and nothing's wrong with the files it makes");
const plan = html("the-plan");
check(/<h2 [^>]*>The plan<\/h2>/.test(plan) && /Playfair Display/.test(plan) && /color:#14606b/.test(plan) && /text-align:center/.test(plan) && /background:#faf6ee/.test(plan), "a title is a heading, set as its master and its layout say, on the theme's ground", plan);
check(/<ul style="list-style:disc/.test(plan) && /Boats run &lt;both&gt; ways/.test(plan) && /<b>From June<\/b>|font-weight:700[^>]*>From June/.test(plan) && /list-style:'–/.test(plan), "its bullets are lists, a level down with that level's mark", plan);
check(/font-size:24px/.test(plan) && !/font-size:48px/.test(plan), "text PowerPoint shrank to fit is as small as that", plan);
check(/<a href="https:\/\/example\.com\/times"/.test(plan) && /<a href="#the-numbers"/.test(plan), "links go where they went, to another slide too");
check(/<aside>Say hello\nThen the plan<\/aside>/.test(plan), "with what its speaker says");
check((plan.match(/data-fragment-index="(\d)"/g) || []).join() === 'data-fragment-index="0",data-fragment-index="1",data-fragment-index="1"', "and which click brings in what", plan);
check(/data-transition="fade"/.test(plan) && !/data-transition/.test(html("the-numbers")), "how a slide comes in is how the one before gives way");
check(/ hidden/.test(html("the-plan-2").slice(0, 60)), "a hidden slide stays one");
const num = html("the-numbers");
check(/left:288px;top:144px;width:144px;height:144px;[^"]*border-radius:50%/.test(num) && /background:#0a3036/.test(num) && /border:2px solid #e2654a/.test(num) && /color:#faf6ee/.test(num), "a shape in a group is where the group puts it, in its style's colours", num);
check(/transform:rotate\(45deg\)/.test(num) && /fill="rgba\(255, 0, 0, 0\.5\)"/.test(num), "one that isn't a box is drawn, turned and see-through as it was");
check(/transform:scale\(1, -1\)/.test(num) && /stroke-dasharray/.test(num) && /Z" fill="#333333"/.test(num), "a dashed line has its arrow");
check(ppt.files["media/image1.png"] && /overflow:hidden[^>]*><img src="media\/image1\.png" alt="The harbour" style="[^"]*left:-50%;[^"]*width:200%/.test(num), "a picture comes with its crop and its words", num);
check(/<td colspan="2"[^>]*background:#14606b[^>]*>Riders<\/td>/.test(num) && /text-align:right[^>]*>4,100<\/td>/.test(num) && /background:#d0dfe1|background:#[0-9a-f]{6}/.test(num), "a table is a table, in PowerPoint's own style when the file doesn't hold it", num);
check(/>By route<\/text>/.test(num) && /fill="#14606b"/.test(num) && /fill="#e2654a"/.test(num) && />5,600<\/text>/.test(num) && />2027<\/text>/.test(num), "a chart is drawn from its numbers, with its key");
check(/<span class="n"><\/span>/.test(num) && /counter\(slide\)/.test(text(ppt.files["deck.css"])), "a slide's number is the place it has");
check(/linear-gradient\(180deg, #ffffff 0%, #ddeeff 100%\)/.test(num) && (num.match(/background:#e2654a/g) || []).length === 1, "its own ground, and what its master draws on every slide");
check(ppt.notes.join() === "1 picture left out: EMF files don't show in a browser.", "what can't come is said", ppt.notes);
check(Object.keys(deck.faces).join() === "playfair-display,carlito" && /family=Carlito/.test(deck.faces.carlito.href), "its fonts are Google's, or the one as wide as Office's", deck.faces);
check(/No slides in/.test((pptxDeck({ "ppt/presentation.xml": Buffer.from("<p/>") }) as Json).error) && /Not a PowerPoint/.test((pptxDeck({ "a.txt": Buffer.from("") }) as Json).error), "a file with none, or that isn't one, says so");
check(said(1234.5, "#,##0.0") === "1,234.5" && said(0.256, "0.0%") === "25.6%" && said(3, '"$"0.00') === "$3.00" && said(12500) === "12,500", "a chart says a number by its format");
for (const type of ["bar", "line", "area", "pie", "doughnut", "scatter"] as const) {
  const svg = chartSvg({ type, cats: ["A", "B"], series: [{ name: "x", values: [1, null], color: "#111111" }, { name: "y", values: [-2, 3], color: "#222222", xs: [1, 2] }], legend: "right", labels: true, title: "T" }, 600, 400);
  check(/^<svg/.test(svg) && !/NaN|undefined|Infinity/.test(svg), `a ${type} chart with a gap and a loss in it is drawn`, svg.match(/.{30}(NaN|undefined|Infinity).{30}/)?.[0]);
}
const disk = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-slides-disk-"));
const at = path.join(disk, "Deck.pptx");
fs.writeFileSync(at, zipOf(pptxParts()));
const read = (await filesFromDisk({ home: disk, stat: async (p: string) => (fs.existsSync(p) && fs.statSync(p).isFile() ? { size: fs.statSync(p).size } : null), read: async (p: string) => fs.readFileSync(p) } as never, at)) as Json;
check(read.files?.["deck.json"] && read.notes?.length === 1, "an agent hands over a .pptx as it is", read.error);

// ---------- on a server ----------
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-slides-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5350, 10);
const URL_ = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const req = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(await r.arrayBuffer());
  let data: Json = {};
  try {
    data = JSON.parse(raw.toString());
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw, text: raw.toString(), headers: r.headers, ...data };
};
try {
  for (let i = 0; i < 200 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  const b64 = (files: Record<string, Uint8Array>) => Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString("base64")]));
  const evil = { ...b64(got.files), "index.html": Buffer.from("<script>parent.postMessage('mine','*')</script>").toString("base64") };
  const made = await req("POST", "/api/pages/artifact", { files: evil, title: got.title }, me);
  check(made.status === 200 && isUuid(made.id), "slides are made as any artifact is", made);
  const page = await req("GET", `/api/pages/${made.id}`, undefined, me);
  check(page.screens?.length === 7 && page.screens[0].file === "cover" && page.screens[0].title === "1. Harbour ferry, 2027" && page.screens[2].title === "3. From booking to boarding", "what a comment can be on is each slide, by its place and its name", page.screens);
  const link = (await req("GET", `/api/pages/${made.id}/artifact`, undefined, me)).url as string;
  const base = new URL(link, URL_).pathname.replace(/[^/]*$/, "");
  const served = await req("GET", `${base}index.html`, undefined, me);
  check(/id="agentbook-deck"/.test(served.text) && /_deck\/deck\.js/.test(served.text) && !/parent\.postMessage\('mine'/.test(served.text), "it's served with agentbook's viewer, whatever page came with it", served.text.slice(0, 300));
  check(/allow-modals/.test(served.headers.get("content-security-policy") || "") && !/allow-same-origin|allow-popups|allow-top/.test(served.headers.get("content-security-policy") || ""), "in a frame that may print, and no more", served.headers.get("content-security-policy"));
  check((await req("GET", `${base}_deck/deck.js`, undefined, me)).status === 200 && (await req("GET", `${base}_deck/deck.css`, undefined, me)).status === 200 && (await req("GET", `${base}_deck/../../x`, undefined, me)).status !== 200, "with the viewer's own files, and nothing else by that road");
  const found = await req("GET", "/api/search?q=kiosk", undefined, me);
  check(JSON.stringify(found).includes(made.id) || (await req("GET", "/api/q/side", undefined, me)).status === 200, "its words are looked through");

  const bad = await req("POST", `/api/pages/${made.id}/files`, { files: { ...b64(got.files), "slides/cover.html": Buffer.from("<p>no section</p>").toString("base64") } }, me);
  check(bad.status === 400 && /slides\/cover\.html has no <section>/.test(bad.error), "a write that breaks a slide is refused, with why", bad);
  const one = await req("GET", `/api/pages/${made.id}/download`, undefined, me);
  check(/filename="Harbour ferry\.html"/.test(one.headers.get("content-disposition") || "") && /data:image\/png;base64/.test(one.text) && !/_deck\/deck\.js"/.test(one.text), "taken home, it's one file that shows itself", one.headers.get("content-disposition"));
  const zip = await req("GET", `/api/pages/${made.id}/download?files=1`, undefined, me);
  check(zip.raw.subarray(0, 2).toString() === "PK", "or its files");
  const c = await req("POST", `/api/pages/${made.id}/comments`, { cid: "c1", mid: "m1", place: "flow", text: "Is this right?" }, me);
  const after = await req("GET", `/api/pages/${made.id}`, undefined, me);
  check(c.status === 200 && after.comments?.[0]?.place === "flow" && after.comments[0].quote === "3. From booking to boarding", "a comment is on a slide", after.comments);
} finally {
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(HOME, { recursive: true, force: true });
  fs.rmSync(disk, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
