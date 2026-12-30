#!/usr/bin/env node
// node mockups/goals/build.mjs <out-dir>: the goals spec as a folder that stands alone, with the app's own stylesheets,
// default theme, icons, birds and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { hueCss } from "../../web/lib/format.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/goals/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const here = (p) => fs.readFileSync(path.join(HERE, p), "utf8");
const icons = read("components/Icon.tsx");
const ICONS = ["alert", "arrowUp", "calendar", "check", "down", "eye", "folder", "group", "hand", "key", "laptop", "pause", "pencil", "stop", "target", "unlock"];
const symbol = (name, body) => `<symbol id="i-${name}" viewBox="0 0 24 24">${body}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map((n) => symbol(n, icons.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1])).join("")}</svg>`;
const KINDS = ["claude", "codex"];
const birds = Object.fromEntries(KINDS.map((k) => [k, birdSrc(birdFor(k))]));
const hues = Object.fromEntries(KINDS.map((k) => [k, hueCss(k)]));
const sheets = ["fonts.css", "agentbook.css", "editions.css", "surfaces.css", "thread.css", "theme.css", "spec.css"];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Goals and leads</title>
<meta name="agentbook:search" content="Goals on agentbook: a thread started as a goal, from the menu on Start, leads the group or task it is in, on the agent's own /goal, with access as a separate setting that starts on Admin. The menu to try, six other ways to start one and every state of a running one, drawn in agentbook's look. Then what a lead can do and what it asks below Admin, the work it books on Tasks for an agent or a person with a day, how Claude Code, Codex and Hermes each do it, what OpenClaw, Grok and Antigravity need, what is built, three real runs, and what was decided.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
${here("page.html")}
<script>const BIRDS = ${JSON.stringify(birds)}, HUES = ${JSON.stringify(hues)};</script>
<script src="data.js"></script>
<script src="figs.js"></script>
</body>
</html>
`);
for (const n of ["spec.css", "figs.js", "data.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
for (const n of ["editions", "surfaces", "thread"]) fs.writeFileSync(path.join(out, `${n}.css`), read(`themes/${n}.css`).replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "theme.css"), editionCss(findEdition("cutout"), ":root[data-edition=cutout]").replaceAll('"./themes/type/plain.svg"', `"data:image/svg+xml,${encodeURIComponent(read("themes/type/plain.svg"))}"`).replaceAll("./themes/", "./")); // a mask can't load from a file in the frame
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").split("\n").find((l) => l.includes('"Space Grotesk"')).replace("./fonts/", "fonts/"));
for (const [from, to] of [["fonts/Geist-Variable.woff2"], ["fonts/GeistMono-Variable.woff2"], ["themes/fonts/space-grotesk-latin-wght-normal.woff2", "fonts/space-grotesk-latin-wght-normal.woff2"], ["themes/art/cutout.svg", "art/cutout.svg"], ["themes/icons/cutout.png", "icons/cutout.png"]]) {
  const at = path.join(out, to || from);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(WEB, from), at);
}
