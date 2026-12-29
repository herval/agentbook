#!/usr/bin/env node
// node mockups/pipeline-runs/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's own stylesheets,
// default theme, icons, birds and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/pipeline-runs/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const icons = read("components/Icon.tsx");
const ICONS = ["menu", "search", "panel", "plus", "x", "check", "laptop", "next", "back", "hand", "clock", "branch", "play", "pause", "undo", "dots", "gear", "pencil", "stop", "arrowUp", "agents", "alert", "history", "repeat", "home", "group", "page", "folder", "clip", "cloud", "lock", "unlock", "eye", "file", "pr", "external", "caret", "pin", "archive", "eyeOff", "trash", "copy", "cards", "comment", "diff", "terminal", "code"];
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.flatMap((n) => {
  const at = icons.match(new RegExp(`^  ${n}: '(.*?)',`, "m"));
  return at ? [`<symbol id="i-${n}" viewBox="0 0 24 24">${at[1]}</symbol>`] : [];
}).join("")}</svg>`;
const birds = Object.fromEntries(["claude", "claude-work", "codex", "antigravity", "grok", "dsh", "hermes"].map((k) => [k, birdSrc(birdFor(k))]));
const sheets = ["fonts.css", "agentbook.css", "editions.css", "surfaces.css", "thread.css", "theme.css", "pipelines.css", "mock.css"];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pipeline run threads</title>
<meta name="agentbook:search" content="A clickable mock of pipelines on agentbook: one thread for each run, with the pipeline's agents in a row on the feed card and on the thread, the one at work lit, each step a subthread, Stop, Approve, Send back and Retry, and an editor where every agent, model, effort level and access can be picked. Sample data, on a desktop and a phone.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body class="menu-drawer">
${sprite}
<div id="app"></div>
<dialog id="ask" class="pipe-dialog"></dialog>
<div id="toast" class="toast" role="status" hidden></div>
<nav class="mk" aria-label="Screens of the mock"></nav>
<script>const BIRDS = ${JSON.stringify(birds)};</script>
<script src="data.js"></script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js", "data.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
fs.copyFileSync(path.join(WEB, "components/pipelines/pipelines.css"), path.join(out, "pipelines.css"));
for (const n of ["editions", "surfaces", "thread"]) fs.writeFileSync(path.join(out, `${n}.css`), read(`themes/${n}.css`).replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "theme.css"), editionCss(findEdition("cutout"), ":root[data-edition=cutout]").replaceAll('"./themes/type/plain.svg"', `"data:image/svg+xml,${encodeURIComponent(read("themes/type/plain.svg"))}"`).replaceAll("./themes/", "./")); // a mask can't load from a file in the frame
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").split("\n").find((l) => l.includes('"Space Grotesk"')).replace("./fonts/", "fonts/"));
for (const [from, to] of [["fonts/Geist-Variable.woff2"], ["fonts/GeistMono-Variable.woff2"], ["themes/fonts/space-grotesk-latin-wght-normal.woff2", "fonts/space-grotesk-latin-wght-normal.woff2"], ["themes/art/cutout.svg", "art/cutout.svg"], ["themes/icons/cutout.png", "icons/cutout.png"]]) {
  const at = path.join(out, to || from);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(WEB, from), at);
}
