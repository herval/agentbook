#!/usr/bin/env node
// node mockups/settings/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's stylesheet, themes,
// artwork, icons and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { editions } from "../../web/themes/catalog.ts";
import { tokens } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/settings/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const src = read("components/Icon.tsx");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["menu", "search", "plus", "x", "check", "laptop", "phone", "key", "download", "copy", "next", "out", "archive", "status", "spark", "lock", "plug", "sync", "gear", "pencil"].map(icon).join("")}</svg>`;
// The connectors' marks, from the app's own table (BRAND_SVG), its JSX as markup.
const conn = read("components/tasks/connectors.tsx");
const brand = (k) => conn.match(new RegExp(`\\b${k}: \\(?\\s*(<svg[\\s\\S]*?</svg>)`))[1].replace(/className/g, "class").replace(/\{(\d+(?:\.\d+)?)\}/g, '"$1"').replace(/strokeWidth/g, "stroke-width").replace(/fillRule/g, "fill-rule").replace(/clipRule/g, "clip-rule").replace(/strokeLinecap/g, "stroke-linecap").replace(/strokeLinejoin/g, "stroke-linejoin");
const brands = Object.fromEntries(["github", "linear", "datadog"].map((k) => [k, brand(k)]));
// Every theme's colors and type, light and dark, as applyEdition writes them.
const vars = (e, dark) => Object.entries(tokens(e, dark)).map(([k, v]) => `--${k}:${v};`).join("").replaceAll("./themes/", "./");
const themes = editions.map((e) => {
  const at = `:root[data-edition="${e.id}"][data-form]`;
  return `${at}{${vars(e, false)}}\n${at}[data-theme=dark]{${vars(e, true)}}\n@media (prefers-color-scheme: dark){${at}:not([data-theme=light]){${vars(e, true)}}}`;
}).join("\n");
const list = [...editions.map((e) => ({ id: e.id, name: e.name, form: e.font.form, tile: e.colors.top, ink: e.foreground, art: `art/${e.id}.svg`, icon: `icons/${e.id}.png` })), { id: "original", name: "Original", tile: "#fbf2e3", ink: "#121821", art: "icons/scamper-192.png", icon: "icons/scamper-192.png" }];
const sheets = ["fonts.css", "agentbook.css", "editions.css", "themes.css", "mock.css"];
fs.mkdirSync(path.join(out, "icons"), { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Settings, four ways</title>
<meta name="agentbook:search" content="A clickable mock of agentbook's redesigned Settings in four directions: Calm (today's page with every card tidied into plain rows), Menu (four words, one quiet page each), Index (every setting on one screen, like the back of a book) and Board (themes, devices and keys drawn as objects). Themes and color modes work. Sample data.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<div id="app"></div>
<dialog id="sheet" class="st-sheet"></dialog>
<div id="toast" class="st-toast" role="status" hidden></div>
<nav class="mk" aria-label="Versions"></nav>
<script>const THEMES = ${JSON.stringify(list)}; const BRANDS = ${JSON.stringify(brands)};</script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
fs.writeFileSync(path.join(out, "editions.css"), read("themes/editions.css").replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "themes.css"), themes);
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").replaceAll("./fonts/", "fonts/"));
for (const [from, to] of [["fonts", "fonts"], ["themes/fonts", "fonts"], ["themes/art", "art"], ["themes/type", "type"], ["themes/icons", "icons"]]) fs.cpSync(path.join(WEB, from), path.join(out, to), { recursive: true, filter: (f) => !/\.(css|txt)$/.test(f) });
fs.copyFileSync(path.join(WEB, "icons/scamper-192.png"), path.join(out, "icons/scamper-192.png"));
