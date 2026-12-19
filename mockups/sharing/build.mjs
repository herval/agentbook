#!/usr/bin/env node
// node mockups/sharing/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's stylesheet, icons,
// fonts and birds in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdSrc } from "../../web/lib/birds.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/sharing/build.mjs <out-dir>");
const src = fs.readFileSync(path.join(WEB, "components/Icon.tsx"), "utf8");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["check", "comment", "down", "eye", "globe", "key", "link", "lock", "pencil", "plus", "x"].map(icon).join("")}<symbol id="i-left" viewBox="0 0 24 24"><path d="m14 7-5 5 5 5"/></symbol></svg>`;
const birds = { claude: birdSrc({ name: "Orbit" }), codex: birdSrc({ name: "Nib" }), gemini: birdSrc({ name: "Pip" }) };
const TABS = [["thread", "Thread"], ["doc", "Doc"], ["app", "Artifact"], ["group", "Group"], ["task", "Task"], ["agent", "Agent"], ["new", "New thread"], ["link", "Opened link"]];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Share control</title>
<meta name="agentbook:search" content="A clickable mock of one Share button on agentbook's threads, docs, artifacts, groups, tasks and agents: people and agents with a role each, a switch for anyone with the link, and the page a stranger opens. Sample data.">
${["fonts.css", "agentbook.css", "mock.css"].map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<nav class="mk" aria-label="Screens">${TABS.map(([id, label]) => `<button type="button" data-kind="${id}">${label}</button>`).join("")}<button class="mk-reset" type="button" data-reset>Reset</button></nav>
<main id="app"></main>
<div id="menu" class="fb-menu pk-menu role-pop" role="menu" hidden></div>
<div id="toast" class="toast" role="status" hidden></div>
<script>const BIRDS = ${JSON.stringify(birds)};</script>
<script src="mock.js"></script>
</body>
</html>
`);
for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
fs.writeFileSync(path.join(out, "fonts.css"), fs.readFileSync(path.join(WEB, "fonts/fonts.css"), "utf8").replaceAll("/fonts/", ""));
for (const n of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) fs.copyFileSync(path.join(WEB, "fonts", n), path.join(out, n));
