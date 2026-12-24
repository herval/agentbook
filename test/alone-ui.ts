#!/usr/bin/env node
// An artifact in one HTML file (Download, HTML: server/api/alone.ts, plugin/shared/alone.ts and web/alone/): each type's, taken
// home and opened from a disk in a real Chrome with no network. What it draws, its pictures, its scripts and modules, the
// pages inside it, the rows it keeps, what a dashboard's numbers were, and what isn't in it.
// Run: node test/alone-ui.ts   (AGENTBOOK_SHOT_DIR=<folder> keeps pictures, and the files)

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { png } from "./board-sample.ts";
import { SHOT_DIR, check, sleep, start, until } from "./harness-chrome.ts";

const t = await start("alone-ui", 7935, 15);
const FILES = SHOT_DIR || path.join(t.HOME, "home");
fs.mkdirSync(FILES, { recursive: true });
type Files = Record<string, string | Buffer>;
const example = (name: string): Files => {
  const root = path.join(import.meta.dirname, "relics", name);
  return Object.fromEntries((fs.readdirSync(root, { recursive: true }) as string[]).filter((p) => fs.statSync(path.join(root, p)).isFile()).map((p) => [p.split(path.sep).join("/"), fs.readFileSync(path.join(root, p))]));
};
try {
  const make = async (title: string, files: Files) => {
    const r = await t.req("POST", "/api/pages/artifact", { cookie: t.cookie, body: { title, files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, Buffer.from(b).toString("base64")])) } });
    if (!r.id) throw new Error(`${title}: ${r.text}`);
    return r.id as string;
  };
  const home = async (name: string, url: string) => {
    const r = await fetch(`${t.URL}${url}?as=html`, { headers: { cookie: t.cookie } });
    const html = await r.text();
    const file = path.join(FILES, `${name}.html`);
    fs.writeFileSync(file, html);
    return { html, file, status: r.status, kind: r.headers.get("content-disposition") || "" };
  };
  const a = await t.openTab();
  await a.cdp("Network.enable");
  await a.cdp("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // A look at it that a page on its way out never answers is asked again.
  const js = (expression: string) => Promise.race([a.js(expression), sleep(1500)]);
  const open = async (file: string) => {
    await js("window.wasHere = true");
    await a.cdp("Page.navigate", { url: String(pathToFileURL(file)) });
    await until(() => js("document.readyState === 'complete' && location.protocol === 'file:' && !window.wasHere"));
  };
  // A doc with a diagram is 6 MB, and keeps a page as slow as CI's from answering for more than 6 s.
  const shows = async (label: string, drawn: string, ms = 20e3) => check(await until(() => js(drawn), ms), label, String(await js("document.body?.innerText.slice(0, 400)")));
  const outside = () => a.js("performance.getEntriesByType('resource').map((r) => r.name).filter((x) => !/^(data|blob):/.test(x)).join()");

  /* ---------- a page ---------- */
  const page = await make("Trip planner", {
    "index.html": `<!doctype html><html><head><title>Trip</title><link rel="stylesheet" href="css/site.css"><link rel="icon" href="img/dot.png">
<script type="importmap">{"imports":{"lib/":"./js/lib/"}}</script></head>
<body><h1 id="name">Trip</h1><img id="still" src="img/dot.png"><img id="late"><p id="mod"></p><p id="lazy"></p><p id="json"></p><p id="xhr"></p><p id="rows"></p>
<iframe id="in" src="more/two.html"></iframe><a id="on" href="more/two.html#deep">Two</a><a id="web" href="https://example.com/x">Web</a>
<script src="js/first.js"></script>
<script type="module" src="js/app.js"></script></body></html>`,
    "css/site.css": '@import "more.css"; #name { background: url("../img/dot.png"); }',
    "css/more.css": "#name { color: rgb(1, 2, 3); }",
    "img/dot.png": png(12, 9, [200, 60, 20]),
    "js/first.js": 'window.first = "</script><!-- still a string"; document.getElementById("late").src = "img/dot.png";',
    "js/app.js": `import { hi } from "./lib/hi.js"; import { by } from "lib/by.js";
document.getElementById("mod").textContent = hi + by + new URL("x.json", import.meta.url).pathname;
import("./lib/lazy.js").then((m) => document.getElementById("lazy").textContent = m.default);
fetch("./data/trip.json").then((r) => r.json()).then((d) => document.getElementById("json").textContent = d.to);
const x = new XMLHttpRequest(); x.open("GET", "data/trip.json"); x.onload = () => document.getElementById("xhr").textContent = JSON.parse(x.responseText).to; x.send();
const db = await claude.use("db"); const user = await claude.use("user");
window.db = db; window.gone = await claude.use("artifact");
db.doc("poll/q").onSnapshot((s) => { document.getElementById("rows").textContent = JSON.stringify(s.data()); });`,
    "js/lib/hi.js": 'import { by } from "./by.js"; export const hi = "hi" + by.length;',
    "js/lib/by.js": 'export const by = " by module ";',
    "js/lib/lazy.js": 'export default "late " + location.protocol;',
    "data/trip.json": '{"to":"Lisbon"}',
    "more/two.html": '<!doctype html><html><head><title>Two</title><link rel="stylesheet" href="../css/site.css"></head><body><h1 id="name">Two</h1><p id="deep">Deep</p><a id="back" href="../index.html">Back</a></body></html>',
    "relic.json": '{"spec":"1.0","title":"Trip planner","capabilities":{"db":{"rules":[{"path":"","read":"view","write":"interact"}]}}}',
    "rows.json": '{"poll/q":{"text":"Where?","votes":2}}',
    "comments.json": '[{"text":"SECRETCOMMENT","on":{"kind":"relic"}}]',
  });
  const p = await home("page", `/api/pages/${page}/download`);
  check(p.status === 200 && /filename="Trip planner\.html"/.test(p.kind), "a page with files of its own downloads as one .html", p.kind || p.html);
  check(!p.html.includes("SECRETCOMMENT"), "without what's said on it");
  await open(p.file);
  await shows("its styles, and the ones those import", "getComputedStyle(document.getElementById('name')).color === 'rgb(1, 2, 3)' && getComputedStyle(document.getElementById('name')).backgroundImage.startsWith('url(\"data:image/png')");
  await shows("its pictures, one a script sets too", "['still', 'late'].every((x) => document.getElementById(x).naturalWidth === 12)");
  await shows("a script whose words would end its tag", "window.first === '</script><!-- still a string'");
  await shows("its modules, by path, by name and on demand", "document.getElementById('mod').textContent === 'hi11 by module /js/x.json' && document.getElementById('lazy').textContent === 'late file:'");
  await shows("what it fetches", "document.getElementById('json').textContent === 'Lisbon' && document.getElementById('xhr').textContent === 'Lisbon'");
  await shows("the rows it kept", "document.getElementById('rows').textContent.includes('Where?')");
  await a.js("db.doc('poll/q').update({ votes: 3 })");
  await shows("which change there", "JSON.parse(document.getElementById('rows').textContent).votes === 3");
  // Chrome refuses a file its localStorage when the page asks too soon, now and then and mostly on a slow machine, so what
  // the page asks for first is checked too (web/alone/main.ts says why).
  await a.cdp("Page.enable");
  const watch = await a.cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.askedFor = []; for (const [on, name] of [[Document.prototype, "cookie"], [window, "localStorage"]]) {
      const was = Object.getOwnPropertyDescriptor(on, name);
      Object.defineProperty(on, name, { ...was, get() { askedFor.push(name); return was.get.call(this); } });
    }`,
  });
  await open(p.file);
  await shows("and stay changed in that browser", "JSON.parse(document.getElementById('rows').textContent || '{}').votes === 3");
  const asked = String(await js("askedFor.join()"));
  check(asked.startsWith("cookie,localStorage"), "asking for localStorage only once the browser has the page", asked);
  await a.cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: watch.result?.identifier });
  check((await outside()) === "", "nothing is asked of anywhere else", await outside());
  await a.shot("page");
  await a.click("#on");
  await shows("a link to another of its pages opens that, at its #name", "document.title === 'Two' && location.hash === '#deep' && getComputedStyle(document.getElementById('name')).color === 'rgb(1, 2, 3)'");
  await a.click("#back");
  await shows("and back", "document.title === 'Trip' && document.getElementById('mod')?.textContent.startsWith('hi11')");

  const plain = '<!doctype html><title>Plain</title><p>Only this</p>';
  check((await home("plain", `/api/pages/${await make("Plain", { "index.html": plain })}/download`)).html === plain, "a page that's one file, and asks agentbook for nothing, is that file");

  /* ---------- the types ---------- */
  const of = async (name: string, more: (files: Files) => void = () => {}) => {
    const files = example(name);
    more(files);
    const r = await t.req("POST", "/api/pages/artifact", { cookie: t.cookie, body: { title: `The ${name}`, files: Object.fromEntries(Object.entries(files).map(([f, b]) => [f, Buffer.from(b).toString("base64")])) } });
    const got = await home(name, /^doc$/.test(name) ? `/api/notes/${r.id}/download` : `/api/pages/${r.id}/download`);
    check(got.status === 200 && got.kind.endsWith('.html"'), `${name}: one .html`, `${got.kind} ${got.html.slice(0, 300)}`);
    await open(got.file);
    return got;
  };
  // Its viewer rather than the plain page a canvas or a system also has for a browser that has none.
  const viewer = (files: Files) => void delete files["index.html"];
  const words = (...all: string[]) => `(() => { const t = document.body.innerText; return ${JSON.stringify(all)}.every((x) => t.includes(x)); })()`;
  // What each page inside this one says, and how wide its heading was drawn. `was`: the frames of what was open before.
  const was: string[] = [];
  const within = async (n: number) => {
    const out: { text: string; wide: number; frame: NonNullable<Awaited<ReturnType<typeof t.frame>>> }[] = [];
    while (out.length < n) {
      const frame = await t.frame(/^about:srcdoc/, was);
      if (!frame) break;
      was.push(frame.id);
      await until(() => frame.js("document.readyState === 'complete' && !!document.body?.innerText.trim()"), 4000);
      out.push({ ...((await frame.js("({ text: document.body.innerText, wide: document.body.firstElementChild?.getBoundingClientRect().width || 0 })")) || { text: "", wide: 0 }), frame });
    }
    return out;
  };
  const alone = async (name: string) => (await a.shot(name), check((await outside()) === "", `${name}: with nothing asked of anywhere else`, await outside()));

  await of("canvas", viewer);
  await shows("canvas: its notes and its screens' names", words("Checkout, two steps", "Pay keeps the cart total in view."));
  const screens = await within(2);
  check(screens.length === 2 && screens.some((x) => x.text.includes("2 items")) && screens.some((x) => x.text.includes("Total $48.00")) && screens.every((x) => x.wide > 100), "canvas: its screens, drawn", JSON.stringify(screens.map((x) => [x.text, x.wide])));
  await alone("canvas");

  await of("sheet");
  await shows("sheet: its cells, formulas worked out", words("Write the spec", "Extract the packages", "$3,600.00", "$4,320.00"));
  await alone("sheet");

  await of("whiteboard");
  await shows("whiteboard: what's on it", words("Checkout", "Cart", "Pay?", "Two steps, no account needed."));
  await alone("whiteboard");

  // Its fonts are the web's, which a deck takes in as it's written. There's no web here, so it's still named.
  await of("slides", (f) => void (f["deck.json"] = String(f["deck.json"]).replace(/,\s*"faces": \{[\s\S]*?\n {2}\}/, "")));
  await shows("slides: how many", words("1 / 2"));
  await a.js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))");
  await shows("slides: and on to the next", words("2 / 2"));
  await alone("slides");

  const saved = await t.req("POST", "/api/pages", { cookie: t.cookie, body: { title: "Counts" } });
  await t.req("POST", `/api/pages/${saved.id}/write`, { cookie: t.cookie, body: { widgets: [
    { id: "signed", type: "metric", title: "Signed up", data: { value: "1,204" } },
    { id: "calc", type: "html", title: "Calculator", data: { html: '<p id="out"></p>', js: "out.textContent = 'Rate ' + agentbook.data.rate * 2;", data: { rate: 21 } } },
    { id: "flow", type: "diagram", title: "Flow", data: { mermaid: "sequenceDiagram\n  Ana->>Rui: Ship" } },
    { id: "said", type: "note", title: "Words", data: { text: "Costs $x^2$ </script><b>bold</b>" } },
  ] } });
  await of("dashboard-html", (f) => {
    f["dashboard.json"] = JSON.stringify({ title: "Signups", params: { plan: "all" }, datasets: { signups: { title: "Signups", source: { kind: "file", path: "data/signups.csv" } }, saved: { title: "Saved", source: { kind: "widget", page: saved.id, widget: "signed" } } } });
    f["data/signups.csv"] = "day,plan,signups\nMon,free,3\nMon,team,4\n";
    f["index.html"] = `<!doctype html><title>Signups</title><select id="plan"><option>all</option><option>team</option></select><p data-draw="n"></p><p data-draw="s"></p><script>
plan.onchange = () => dash.setParams({ plan: plan.value });
dash.draw("n", (el) => { const d = dash.data("signups"), p = dash.params().plan; el.textContent = d.status === "ok" ? "Total " + d3.sum(d.data.filter((r) => p === "all" || r.plan === p), (r) => +r.signups) : d.message || ""; });
dash.draw("s", (el) => { const d = dash.data("saved"); el.textContent = d.status === "ok" ? "Saved " + JSON.stringify(d.data) : d.message || ""; });
</script>`;
  });
  await shows("dashboard-html: its numbers, from its own file", words("Total 7"));
  await shows("dashboard-html: and those of another dashboard, as they were", words("Saved", "1,204"));
  await a.js("plan.value = 'team'; plan.onchange()");
  await shows("dashboard-html: its filters", words("Total 4"));
  await alone("dashboard-html");

  await of("design-system", viewer);
  await shows("design-system: its colors and type", words("Harbor", "#e8efe9", "Avenir Next", "Sailing"));
  await a.js("document.querySelector('iframe')?.scrollIntoView()");
  const parts = await within(1);
  check(parts.length === 1 && /Buy ticket/.test(parts[0].text) && parts[0].wide > 10, "design-system: its components, drawn", JSON.stringify(parts.map((x) => [x.text, x.wide])));
  await alone("design-system");
  await of("design-system-page");
  await shows("design-system-page: the page it comes with", words("Sailings today", "Late, now 14:35"));
  await alone("design-system-page");

  /* ---------- a doc, and a grid ---------- */
  const doc = await of("doc", (f) => {
    f["files/calc.html"] = '<!doctype html><p id="out"></p><script>out.textContent = "Calculated " + 6 * 7;</script>';
    f["doc.md"] = `${f["doc.md"]}\n\n![Calculator](files/calc.html)\n`;
  });
  check(!doc.html.includes("Every Friday"), "doc: without its notes to agents");
  await shows("doc: its words, table and formulas", `${words("Launch plan", "Extract the packages", "5,300")} && document.querySelectorAll('math').length > 2`);
  await shows("doc: its diagram", "[...document.querySelectorAll('svg')].some((x) => x.textContent.includes('Packages') && x.getBoundingClientRect().width > 100)");
  const figure = await within(1);
  check(figure[0]?.text.includes("Calculated 42"), "doc: its figure, which runs", JSON.stringify(figure.map((x) => x.text)));
  await alone("doc");
  await a.js("[...document.querySelectorAll('button, [role=tab]')].find((x) => x.textContent.trim() === 'Notes').click()");
  await shows("doc: its other tab", words("spec 1.0 drafted"));

  await of("dashboard-grid");
  await shows("dashboard-grid: its widgets", words("99.95", "GET /cart", "Slowest endpoints"));
  await shows("dashboard-grid: its filters, and a query with no answer", words("Service: api", "No data: datadog isn't connected."));
  await alone("dashboard-grid");
  const grid = await home("grid", `/api/pages/${saved.id}/download`);
  await open(grid.file);
  await shows("a dashboard of widgets: its numbers and words", words("1,204", "</script>"));
  await shows("a dashboard of widgets: its diagram", "[...document.querySelectorAll('svg')].some((x) => x.textContent.includes('Rui') && x.getBoundingClientRect().width > 100)");
  const calc = await within(1);
  check(calc[0]?.text.includes("Rate 42"), "a dashboard of widgets: its live widget, with its data", JSON.stringify(calc.map((x) => x.text)));
  await alone("grid");
  check(t.errors.length === 0, "with no script failing in any of them", t.errors.join("\n"));
} catch (e) {
  check(false, "it ran to its end", (e as Error).stack);
}
await t.end();
