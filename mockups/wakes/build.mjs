#!/usr/bin/env node
// node mockups/wakes/build.mjs [out-dir]: index.html with the page's own icons, birds and stylesheet. With an out-dir,
// a folder that stands alone (its stylesheet and fonts copied in), for an artifact.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { birdSrc } from "../../web/lib/birds.ts";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
const src = fs.readFileSync(path.join(WEB, "components/Icon.tsx"), "utf8");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["bell", "check", "clip", "clock", "down", "arrowUp", "merge", "next", "pause", "pencil", "pr", "send", "tasks", "x"].map(icon).join("")}</svg>`;
const names = fs.readFileSync(path.join(WEB, "lib/birds.ts"), "utf8").match(/export const flock = \{([\s\S]*?)\n\}/)[1].match(/^ {2}(\w+):/gm).map((x) => x.trim().slice(0, -1));
const birds = { claude: birdSrc({ name: names[0] }), codex: birdSrc({ name: names[3] }), scout: birdSrc({ name: names[6] }) };
const css = out ? ["fonts.css", "agentbook.css", "mock.css"] : ["../../web/agentbook.css", "mock.css"];
fs.mkdirSync(out || HERE, { recursive: true });
fs.writeFileSync(
  path.join(out || HERE, "index.html"),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wake-ups and pings</title>
<meta name="agentbook:search" content="A clickable mock of how a thread in agentbook shows what woke its agent (ab_when) and what another thread told it (ab_ping), in the conversation and in the queue. Switch between today's text, a line, a card and a track. The thread is made up.">
${css.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<div class="mk"><span>Mock</span><div class="mk-seg" role="group" aria-label="Design"><button type="button" data-look="today">Today</button><button type="button" data-look="a">A. Line</button><button type="button" data-look="b">B. Card</button><button type="button" data-look="c">C. Track</button></div></div>
<main id="app"></main>
<script>const BIRDS = ${JSON.stringify(birds)};</script>
<script src="mock.js"></script>
</body>
</html>
`,
);
if (out) {
  for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
  fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
  fs.writeFileSync(path.join(out, "fonts.css"), fs.readFileSync(path.join(WEB, "fonts/fonts.css"), "utf8").replaceAll("/fonts/", ""));
  for (const n of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) fs.copyFileSync(path.join(WEB, "fonts", n), path.join(out, n));
}
