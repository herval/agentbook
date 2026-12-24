#!/usr/bin/env node
// node mockups/mcp-servers/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's own stylesheets,
// default theme, artwork, icons, connector marks and fonts in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdFor, birdSrc } from "../../web/lib/birds.ts";
import { findEdition } from "../../web/themes/catalog.ts";
import { editionCss } from "../../web/themes/palette.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/mcp-servers/build.mjs <out-dir>");
const read = (p) => fs.readFileSync(path.join(WEB, p), "utf8");
const src = read("components/Icon.tsx");
const ICONS = ["menu", "search", "plus", "x", "check", "laptop", "phone", "key", "download", "copy", "next", "back", "out", "archive", "status", "spark", "lock", "plug", "sync", "gear", "pencil", "hand", "clip", "clock", "down", "stop", "pin", "eyeOff", "link", "page", "repo", "terminal", "external", "code", "comment", "diff", "chip", "gauge"];
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map((n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`).join("")}</svg>`;
// The marks of the connectors there are, from the app's own table (BRAND_SVG), its JSX as markup; the servers' own from
// marks/ (Simple Icons, CC0).
const conn = read("components/tasks/connectors.tsx");
const own = (k) => conn.match(new RegExp(`\\b${k}: \\(?\\s*(<svg[\\s\\S]*?</svg>)`))[1].replace(/\{(\d+(?:\.\d+)?)\}/g, '"$1"').replace(/([a-z])([A-Z][a-z]+)=/g, (_, a, b) => `${a}-${b.toLowerCase()}=`).replace("view-box", "viewBox");
const marks = Object.fromEntries(["github", "linear", "datadog", "openai", "gemini", "jev", "boat", "exe", "sprites"].map((k) => [k, own(k)]));
for (const f of fs.readdirSync(path.join(HERE, "marks"))) marks[f.replace(".svg", "")] = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${fs.readFileSync(path.join(HERE, "marks", f), "utf8").match(/ d="([^"]+)"/)[1]}"/></svg>`;
const sheets = ["fonts.css", "agentbook.css", "editions.css", "surfaces.css", "thread.css", "theme.css", "mock.css"];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en" data-edition="cutout" data-form="mono">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connectors with MCP servers</title>
<meta name="agentbook:search" content="A clickable mock of agentbook's Connectors page with MCP servers on it (Gmail, Notion, Sentry, Slack, any address): adding one, what agents may read and change, tool by tool, which workspaces and machines have it, the log, and a thread that asks before an email goes out. Sample data, in agentbook's own look, light and dark.">
${sheets.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body class="menu-drawer">
${sprite}
<div id="app"></div>
<dialog id="modal" class="viewer modal modal--add modal--form"></dialog>
<div id="toast" class="toast" role="status" hidden></div>
<nav class="mk" aria-label="Screens of the mock"></nav>
<script>const MARKS = ${JSON.stringify(marks)}; const BIRD = ${JSON.stringify(birdSrc(birdFor("claude")))};</script>
<script src="data.js"></script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js", "data.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
for (const n of ["editions", "surfaces", "thread"]) fs.writeFileSync(path.join(out, `${n}.css`), read(`themes/${n}.css`).replace('@import "./fonts.css";', ""));
fs.writeFileSync(path.join(out, "theme.css"), editionCss(findEdition("cutout"), ":root[data-edition=cutout]").replaceAll('"./themes/type/plain.svg"', `"data:image/svg+xml,${encodeURIComponent(read("themes/type/plain.svg"))}"`).replaceAll("./themes/", "./")); // a mask can't load from a file in the frame
fs.writeFileSync(path.join(out, "fonts.css"), read("fonts/fonts.css").replaceAll("/fonts/", "fonts/") + read("themes/fonts.css").split("\n").find((l) => l.includes('"Space Grotesk"')).replace("./fonts/", "fonts/"));
for (const [from, to] of [["fonts/Geist-Variable.woff2"], ["fonts/GeistMono-Variable.woff2"], ["themes/fonts/space-grotesk-latin-wght-normal.woff2", "fonts/space-grotesk-latin-wght-normal.woff2"], ["themes/art/cutout.svg", "art/cutout.svg"], ["themes/icons/cutout.png", "icons/cutout.png"]]) {
  const at = path.join(out, to || from);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.copyFileSync(path.join(WEB, from), at);
}
