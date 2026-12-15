#!/usr/bin/env node
// node mockups/compact-asks/build.mjs [out-dir] [rows.js] [strip]: index.html with the page's own icons and stylesheet. With an out-dir,
// a folder that stands alone (its stylesheet and fonts copied in), for an artifact.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, "../../web");
const out = process.argv[2];
// Rows other than the demo's (real threads stay out of the repo): a rows.js that sets window.MOCK_ROWS, and what the strip says.
const rows = process.argv[3];
const says = process.argv[4] || "Mock, sample threads";
const src = fs.readFileSync(path.join(WEB, "components/Icon.tsx"), "utf8");
const icon = (n) => `<symbol id="i-${n}" viewBox="0 0 24 24">${src.match(new RegExp(`^  ${n}: '(.*?)',`, "m"))[1]}</symbol>`;
const sprite = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${["bot", "folder", "status", "sort", "steps", "down", "check"].map(icon).join("")}</svg>`;
const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
const f = (n, label, cls = "") => `<div class="fb-f ${cls}"><button class="fb-opt" type="button" aria-label="${label}">${I(n)}${label === "Compact" ? "" : `<span${cls.includes("is-set") ? ' class="fb-v"' : ""}>${label}</span>`}</button></div>`;
const css = out ? ["fonts.css", "agentbook.css", "mock.css"] : ["../../web/agentbook.css", "mock.css"];
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Compact with asks</title>
<meta name="agentbook:search" content="A clickable mock of agentbook's Compact feed where a thread that needs you has a yellow box under its row with what it needs and the buttons to answer it there. Switch between that and today's rows. ${rows ? "Its threads are herval's own, as they stood when it was made." : "Its threads are the demo's."}">
${css.map((c) => `<link rel="stylesheet" href="${c}">`).join("\n")}
</head>
<body>
${sprite}
<div class="mk"><span>${says}</span><div class="mk-seg" role="group" aria-label="Which rows"><button type="button" data-look="today">Today</button><button type="button" data-look="box">Yellow boxes</button></div><button class="mk-reset" type="button" data-reset>Reset</button></div>
<main class="mk-feed"><section class="card feed-rows" aria-label="Threads">
<div class="list-head is-sticky" role="group" aria-label="Filters"><div class="lh-title"><div class="fb-f fb-title"><button class="fb-opt" type="button"><span>Feed</span></button></div></div>${f("bot", "Agent")}${f("folder", "Workspace")}${f("status", "Status")}${f("sort", "Needs you", "fb-sort is-set")}${f("steps", "Compact", "fb-show")}</div>
<div id="rows"></div>
</section></main>
${rows ? '<script src="rows.js"></script>\n' : ""}<script src="mock.js"></script>
</body>
</html>
`;
fs.writeFileSync(path.join(out || HERE, "index.html"), html);
if (out) {
  if (rows) fs.copyFileSync(rows, path.join(out, "rows.js"));
  for (const n of ["mock.css", "mock.js"]) fs.copyFileSync(path.join(HERE, n), path.join(out, n));
  fs.copyFileSync(path.join(WEB, "agentbook.css"), path.join(out, "agentbook.css"));
  fs.writeFileSync(path.join(out, "fonts.css"), fs.readFileSync(path.join(WEB, "fonts/fonts.css"), "utf8").replaceAll("/fonts/", ""));
  for (const n of ["Geist-Variable.woff2", "GeistMono-Variable.woff2"]) fs.copyFileSync(path.join(WEB, "fonts", n), path.join(out, n));
}
