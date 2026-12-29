#!/usr/bin/env node
// node mockups/option-lines/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's own stylesheets,
// default theme, icons, bird and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/option-lines/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const icons = read("components/Icon.tsx");
const ICONS = ["hand", "clip", "arrowUp", "down", "check"];
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map((n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${icons.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`).join("")}</svg>`;
// What the app sends for picks that go in parallel, as its own code says it.
const parallel = read("components/thread/reply-choices.ts").match(/PARALLEL_SAYS = "(.*?)";/)[1];
const sheets = ["fonts.css", "agentbook.css", "editions.css", "surfaces.css", "thread.css", "theme.css", "mock.css"];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Options in the reply box</title>
<meta name="agentbook:search" content="A clickable mock of agentbook where ticking an option on an agent's reply adds a line to the reply box, to edit before sending, and unticking takes the line out unless you changed it. In parallel is a checkbox by Send. On a thread's page and in Chat, beside how both work today. Sample thread.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<nav class="mk" aria-label="Mock"><div class="mk-seg" role="group" aria-label="Version"><button type="button" data-look="new">New</button><button type="button" data-look="today">Today</button></div><div class="mk-seg" role="group" aria-label="Screen"><button type="button" data-view="thread">Thread</button><button type="button" data-view="chat">Chat</button></div><button class="mk-reset" type="button" data-reset>Reset</button></nav>
<div id="app"></div>
<script>const FACE = ${JSON.stringify(birdSrc(birdFor("claude")))}, PARALLEL = ${JSON.stringify(parallel)};</script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
for (const n of ["editions", "surfaces", "thread"]) fs.writeFileSync(path.join(out, `${n}.css`), read(`themes/${n}.css`).replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "theme.css"), editionCss(findEdition("cutout"), ":root[data-edition=cutout]").replaceAll('"./themes/type/plain.svg"', `"data:image/svg+xml,${encodeURIComponent(read("themes/type/plain.svg"))}"`).replaceAll("./themes/", "./"));
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").split("\n").find((l) => l.includes('"Space Grotesk"')).replace("./fonts/", "fonts/"));
for (const [from, to] of [["fonts/Geist-Variable.woff2"], ["fonts/GeistMono-Variable.woff2"], ["themes/fonts/space-grotesk-latin-wght-normal.woff2", "fonts/space-grotesk-latin-wght-normal.woff2"], ["themes/art/cutout.svg", "art/cutout.svg"], ["themes/icons/cutout.png", "icons/cutout.png"]]) {
  const at = path.join(out, to || from);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(WEB, from), at);
}
