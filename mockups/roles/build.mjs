#!/usr/bin/env node
// node mockups/roles/build.mjs <out-dir>: the mock as a folder that stands alone, with the app's stylesheet, icons, fonts
// and birds in it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdSrc } from "../../web/lib/birds.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
if (!out) throw new Error("Say where: node mockups/roles/build.mjs <out-dir>");
const src = fs.readFileSync(path.join(WEB, "components/Icon.tsx"), "utf8");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["check", "comment", "down", "eye", "key", "pencil", "plus", "x"].map(icon).join("")}<symbol id="i-left" viewBox="0 0 24 24"><path d="m14 7-5 5 5 5"/></symbol></svg>`;
const birds = { claude: birdSrc({ name: "Orbit" }), codex: birdSrc({ name: "Nib" }), gemini: birdSrc({ name: "Pip" }) };
const tab = (id, label) => `<button type="button" data-kind="${id}">${label}</button>`;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "index.html"), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Role picker</title>
<meta name="agentbook:search" content="A clickable mock of agentbook's role picker: add a person or an agent to a page, a group, a task or a thread as Viewer, Commenter, Editor or Owner, change a role, and pick one for an agent you mention. Sample data.">
${["fonts.css", "agentbook.css", "mock.css"].map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<div class="mk"><div class="mk-seg" role="group" aria-label="Shared thing">${tab("page", "Page")}${tab("group", "Group")}${tab("task", "Task")}${tab("thread", "Thread")}</div><button class="mk-reset" type="button" data-reset>Reset</button></div>
<main id="app"></main>
<div id="menu" class="fb-menu pk-menu" role="menu" hidden></div>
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
