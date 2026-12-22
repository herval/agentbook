#!/usr/bin/env node
// node mockups/chrome-panel/build.mjs [out.html]: index.html with the page's own icons, birds, colors and stylesheets.
// With a path, one file that opens on its own (stylesheets, fonts and script in it), to hand over.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
const read = (f) => fs.readFileSync(f, "utf8");
const src = read(path.join(WEB, "components/Icon.tsx"));
const parts = read(path.join(HERE, "../../extension/parts.tsx"));
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const own = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24"><path d="${parts.match(new RegExp(`"${n}": "(.*?)"`))[1]}"/></symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["search", "plus", "clip", "bookmarkOff", "hand", "folder", "repo", "branch", "home", "arrowUp", "check", "down", "external", "pencil", "x", "pin", "worktree", "clock", "globe"].map(icon).join("")}${["target", "camera", "screen"].map(own).join("")}</svg>`;
const edition = findEdition("cutout");
const faces = Object.fromEntries(["claude", "codex"].map((id) => [id, birdSrc(birdFor(id))]));
const sheets = ["fonts/fonts.css", "agentbook.css", "themes/fonts.css", "themes/editions.css", "themes/surfaces.css"];
// One file: only the fonts this edition uses, in it.
const FONTS = ["Geist-Variable", "GeistMono-Variable", "space-grotesk"];
const inFile = (f) => read(path.join(WEB, f)).replace(/@font-face\s*{[^}]*}/g, (face) => {
  const url = face.match(/url\("([^"]+)"\)/)[1];
  if (!FONTS.some((n) => url.includes(n))) return "";
  const at = url.startsWith("/") ? path.join(WEB, url) : path.join(WEB, path.dirname(f), url);
  return face.replace(url, `data:font/woff2;base64,${fs.readFileSync(at).toString("base64")}`);
});
const css = out
  ? [...sheets.map(inFile), read(path.join(HERE, "mock.css"))].map((c) => `<style>${c}</style>`).join("\n")
  : [...sheets.map((c) => `../../web/${c}`), "mock.css"].map((c) => `<link rel="stylesheet" href="${c}">`).join("\n");
const art = read(path.join(WEB, "themes/art/cutout.svg")).replace("<svg ", '<svg class="mk-mascot" ');
const js = `window.FACES=${JSON.stringify(faces)};`;
const html = `<!doctype html>
<html lang="en" data-edition="cutout" data-form="${edition.font.form}" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>agentbook in Chrome's side panel</title>
${css}
<style>${editionCss(edition, ":root[data-edition][data-form]")}</style>
</head>
<body>
${sprite}
<div class="mk"><span>Mock, sample data</span><div class="mk-seg" role="group" aria-label="Screen"><button type="button" data-view="new">New thread</button><button type="button" data-view="threads">Threads</button><button type="button" data-view="project">Project</button><button type="button" data-view="thread">In a thread</button></div></div>
<div class="mk-win">
  <div class="mk-page" aria-hidden="true"></div>
  <aside class="mk-side" aria-label="Side panel">
    <div class="mk-chrome" aria-hidden="true">${art.replace("mk-mascot", "mk-tile")}<span>Agentbook</span><svg class="i"><use href="#i-pin"></use></svg><svg class="i"><use href="#i-x"></use></svg></div>
    <div class="cp" id="panel"></div>
  </aside>
</div>
<template id="mascot">${art}</template>
<script>${js}</script>
${out ? `<script>${read(path.join(HERE, "mock.js"))}</script>` : '<script src="mock.js"></script>'}
</body>
</html>
`;
fs.writeFileSync(out || path.join(HERE, "index.html"), html);
