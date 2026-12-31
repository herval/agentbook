#!/usr/bin/env node
// node mockups/comment-anything/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's own
// stylesheets, default theme, icons, bird and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/comment-anything/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const icons = read("components/Icon.tsx");
const ICONS = ["arrowUp", "clip", "comment", "copy", "down", "download", "external", "send", "x"];
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map((n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${icons.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`).join("")}</svg>`;
// The chart's own styles are its package's, in the nearest node_modules (a worktree uses the main checkout's).
let up = HERE;
while (!fs.existsSync(path.join(up, "node_modules/@open-relics/react/src/chart.css"))) {
  if (up === path.dirname(up)) throw new Error("Run npm ci first: the chart's styles are in @open-relics/react.");
  up = path.dirname(up);
}
const sheets = ["fonts.css", "chart.css", "agentbook.css", "editions.css", "surfaces.css", "thread.css", "theme.css", "mock.css"];
const views = [["file", "File"], ["reply", "Reply"], ["page", "Page"], ["chart", "Chart"], ["picture", "Picture"]];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Comment on anything</title>
<meta name="agentbook:search" content="A clickable mock of agentbook where you select words in a file or an agent's reply, or press Comment on a page, a chart or a picture, and what you write goes to the agent with that part quoted. Comments from several places gather in the reply box and go out as one message. Sample thread about a plant shop's saved carts.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<nav class="mk" aria-label="Mock"><div class="mk-seg" role="group" aria-label="Comment on">${views.map(([k, n]) => `<button type="button" data-go="${k}">${n}</button>`).join("")}</div><button class="mk-reset" type="button" data-reset>Reset</button></nav>
<div id="app"></div>
<div id="over"></div>
<div id="pops"></div>
<script>const FACE = ${JSON.stringify(birdSrc(birdFor("claude")))};</script>
<script src="shop.js"></script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js", "shop.js", "cart-phone.png"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
fs.copyFileSync(path.join(up, "node_modules/@open-relics/react/src/chart.css"), path.join(out, "chart.css"));
for (const n of ["editions", "surfaces", "thread"]) fs.writeFileSync(path.join(out, `${n}.css`), read(`themes/${n}.css`).replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "theme.css"), editionCss(findEdition("cutout"), ":root[data-edition=cutout]").replaceAll('"./themes/type/plain.svg"', `"data:image/svg+xml,${encodeURIComponent(read("themes/type/plain.svg"))}"`).replaceAll("./themes/", "./"));
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").split("\n").find((l) => l.includes('"Space Grotesk"')).replace("./fonts/", "fonts/"));
for (const [from, to] of [["fonts/Geist-Variable.woff2"], ["fonts/GeistMono-Variable.woff2"], ["themes/fonts/space-grotesk-latin-wght-normal.woff2", "fonts/space-grotesk-latin-wght-normal.woff2"], ["themes/art/cutout.svg", "art/cutout.svg"], ["themes/icons/cutout.png", "icons/cutout.png"]]) {
  const at = path.join(out, to || from);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(WEB, from), at);
}
