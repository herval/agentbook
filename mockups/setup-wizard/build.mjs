#!/usr/bin/env node
// node mockups/setup-wizard/build.mjs <out.html>: the setup wizard's mock as one HTML file that opens with no network,
// with the app's stylesheets, themes, artwork, birds, icons and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { editions } from "../../web/themes/catalog.ts";
import { tokens } from "../../web/themes/palette.ts";
import { birdSvg, colors, flock } from "../../web/lib/birds.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/setup-wizard/build.mjs <out.html>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const TYPES = { svg: "image/svg+xml", png: "image/png", woff2: "font/woff2" };
const data = (file) => `data:${TYPES[path.extname(file).slice(1)]};base64,${fs.readFileSync(file).toString("base64")}`;
// Every url() that names one of the app's files, as the file itself. `from` is the folder the sheet is served from.
const inline = (css, from) =>
  css.replace(/url\((["']?)(?!data:)([^"')]+)\1\)/g, (all, q, ref) => {
    const file = ref.startsWith("/") ? path.join(WEB, ref) : path.join(from, ref);
    return fs.existsSync(file) ? `url("${data(file)}")` : all;
  });

const src = read("components/Icon.tsx");
const ICONS = ["check", "x", "laptop", "plus", "download", "next", "back", "cards", "steps", "board", "inbox", "image", "split", "comment", "clock", "folder", "sync", "alert", "down", "terminal"];
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map(icon).join("")}</svg>`;

// Every theme's colors and type, light and dark, as applyEdition writes them.
const vars = (e, dark) => Object.entries(tokens(e, dark)).map(([k, v]) => `--${k}:${v};`).join("");
const themes = editions.map((e) => {
  const at = `:root[data-edition="${e.id}"][data-form]`;
  return `${at}{${vars(e, false)}}\n${at}[data-theme=dark]{${vars(e, true)}}\n@media (prefers-color-scheme: dark){${at}:not([data-theme=light]){${vars(e, true)}}}`;
}).join("\n");
const THEMES = [
  { id: "original", name: "Original", form: "", tile: "#fbf2e3", ink: "#121821", art: data(path.join(WEB, "icons/scamper-192.png")) },
  ...editions.map((e) => ({ id: e.id, name: e.name, form: e.font.form, tile: e.colors.top, ink: e.foreground, art: data(path.join(WEB, `themes/art/${e.id}.svg`)), word: data(path.join(WEB, `themes/type/${e.word}.svg`)) })),
];
// The agents' birds, as the app draws them for an agent of each kind on its own machine.
const bird = (name) => `data:image/svg+xml,${encodeURIComponent(birdSvg({ name }))}`;
const BIRDS = { claude: bird("Orbit"), codex: bird("Nib"), hermes: bird("Echo"), grok: bird("Huff"), antigravity: bird("Pip"), dsh: bird("Chomp") };
const HUES = Object.fromEntries(Object.entries({ claude: "Orbit", codex: "Nib", hermes: "Echo", grok: "Huff", antigravity: "Pip", dsh: "Chomp" }).map(([k, n]) => [k, colors[flock[n].color][1]]));

const css = [
  inline(read("fonts/fonts.css"), path.join(WEB, "fonts")),
  inline(read("themes/fonts.css"), path.join(WEB, "themes")),
  read("agentbook.css"),
  read("themes/editions.css").replace('@import "./fonts.css";', ""),
  read("themes/surfaces.css"),
  read("themes/picker.css"),
  inline(themes, WEB),
  fs.readFileSync(path.join(HERE, "mock.css"), "utf8"),
].join("\n");

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Setup wizard</title>
<style>${css.replace(/<\/style/gi, "<\\/style")}</style>
</head>
<body>
${sprite}
<div id="app"></div>
<div id="toast" class="sw-toast" role="status" hidden></div>
<script>const THEMES = ${JSON.stringify(THEMES)}; const BIRDS = ${JSON.stringify(BIRDS)}; const HUES = ${JSON.stringify(HUES)};</script>
<script>${fs.readFileSync(path.join(HERE, "mock.js"), "utf8")}</script>
</body>
</html>
`);
console.log("built", out, `${(fs.statSync(out).size / 1024).toFixed(0)} KB`);
