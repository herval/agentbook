#!/usr/bin/env node
// node mockups/held-comments/build.mjs [out-dir]: index.html with the page's own icons and stylesheet. With an out-dir, a
// folder that stands alone (its stylesheet and fonts copied in), for an artifact.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
const src = fs.readFileSync(path.join(WEB, "components/Icon.tsx"), "utf8");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const ICONS = ["send", "hand", "check", "x", "undo", "group", "comment", "bars", "note", "spark", "inbox", "arrowUp", "bot"];
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${ICONS.map(icon).join("")}</svg>`;
const css = out ? ["fonts.css", "agentbook.css", "mock.css"] : ["../../web/agentbook.css", "mock.css"];
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Held for your agents</title>
<meta name="agentbook:search" content="A clickable mock of agentbook holding what other people write for your agents until you send or reject each one: on a thread, in a group, and in one Held list where several go at once. Sample people and threads.">
${css.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<div class="mk"><span>Mock, sample people</span><div class="mk-seg" role="group" aria-label="Screen"><button type="button" data-view="thread">Thread</button><button type="button" data-view="group">Group</button><button type="button" data-view="held">Held</button></div><button class="mk-reset" type="button" data-reset>Reset</button></div>
<main class="mk-page" id="page"></main>
<div class="toast" id="toast" role="status" hidden></div>
<script src="mock.js"></script>
</body>
</html>
`;
fs.writeFileSync(path.join(out || HERE, "index.html"), html);
if (out) {
  for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
  fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
  fs.writeFileSync(path.join(out, "fonts.css"), fs.readFileSync(path.join(WEB, "fonts/fonts.css"), "utf8").replaceAll("/fonts/", ""));
  for (const n of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) fs.copyFileSync(path.join(WEB, "fonts", n), path.join(out, n));
}
