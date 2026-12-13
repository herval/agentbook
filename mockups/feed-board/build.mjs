#!/usr/bin/env node
// Builds mockups/feed-board/board.html: the demo's feed (src/feed-dump.html, a DOM dump of #/ with scripts stripped)
// with its main column turned into a Board, its threads (src/feed.json) in four columns by status.
// Run: node mockups/feed-board/build.mjs   then open mockups/feed-board/board.html
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dump = fs.readFileSync(path.join(HERE, "src/feed-dump.html"), "utf8");
const items = JSON.parse(fs.readFileSync(path.join(HERE, "src/feed.json"), "utf8"));

// The demo marks none of its threads finished: three that ended with their work done stand in for Done here.
const FINISHED = new Set(["The smoke test waits for the server", "Add a health check", "Speed up the importer"]);
const NOW = Math.max(...items.filter((x) => x.updated).map((x) => Date.parse(x.updated))) + 60e3;

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
const ago = (at) => {
  const m = Math.max(1, Math.round((NOW - Date.parse(at)) / 60e3));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
const worked = (ms) => {
  const m = Math.round(ms / 60e3);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
};
const HUES = {
  claude: ["#6a4fd1", "#eeeafb", "C"],
  codex: ["#d9434b", "#fce8e9", "Co"],
  "openclaw-main": ["#d9434b", "#fce8e9", '<span class="em">🦆</span>'],
  reel: ["#c2418f", "#fae6f1", "R"],
  person: ["#0f7b6c", "#e3f4f1", "A"],
};
const AGENT = { claude: "Claude", codex: "Codex", "openclaw-main": "Pato", reel: "reel", "laptop~claude": "Claude" };
function who(x) {
  if (x.talk) {
    const [hue, tint] = HUES.person;
    const name = x.owner === "Demo" ? "You" : x.owner;
    return { av: `<span class="av av--xs" style="--hue: ${hue}; --tint: ${tint};">${name[0]}</span>`, name: x.guest ? `${name}, with Claude ${x.guest}` : name };
  }
  const key = x.agent?.includes("~") ? x.agent.split("~")[1] : x.agent;
  const [hue, tint, letter] = HUES[key] || HUES.claude;
  return { av: `<span class="av av--xs" style="--hue: ${hue}; --tint: ${tint};">${letter}</span>`, name: `${AGENT[x.agent] || x.agent}${x.label ? ` ${x.label}` : ""}` };
}
const where = (x) => [x.ws?.[0], x.branch && x.branch !== "main" ? x.branch : null].filter(Boolean);

// What a thread asks, as the Tasks board shows it: the question in a white box on the yellow card, with its buttons.
function ask(x) {
  const q = x.q;
  if (!q) return `<div class="bcard-ask"><p>${esc(x.text)}</p><div class="bcard-acts"><button class="btn btn--sm btn--dark" type="button">Reply</button></div></div>`;
  if (q.kind === "permission")
    return `<div class="bcard-ask"><p><b>${esc(x.label)}</b> wants to use ${esc(q.tool)}: <code>${esc(q.preview)}</code></p><div class="bcard-acts"><button class="btn btn--sm btn--dark" type="button">Allow</button><button class="btn btn--sm" type="button">Deny</button></div></div>`;
  const opts = q.kind === "approve" ? ["Yes", "No"] : q.options.length && q.options.length <= 3 ? q.options : [];
  const btns = opts.length ? opts.map((o, i) => `<button class="btn btn--sm${i ? "" : " btn--dark"}" type="button">${esc(o)}</button>`).join("") : '<button class="btn btn--sm btn--dark" type="button">Answer</button>';
  return `<div class="bcard-ask"><p>${esc(q.title)}</p><div class="bcard-acts">${btns}</div></div>`;
}
function prLine(pr) {
  if (!pr) return "";
  const c = pr.checks || { pass: 0, fail: 0, pending: 0, total: 0 };
  const dots = [...Array(c.pass).fill("ok"), ...Array(c.fail).fill("bad"), ...Array(c.pending).fill("wait")].map((k) => `<i class="ck ck--${k}"></i>`).join("");
  const words = pr.merged ? "merged" : c.fail ? `${c.fail} failing` : c.pending ? "checks running" : pr.review === "changes" ? "changes asked" : "ready";
  return `<div class="fcard-pr${pr.merged ? " is-merged" : c.fail ? " is-red" : ""}">${I(pr.merged ? "merge" : "pr")}<b>#${pr.n}</b><span class="ck-row">${dots}</span><span>${words}</span></div>`;
}
const archiveBtn = `<button class="fcard-x" type="button" title="Archive" aria-label="Archive">${I("archive")}</button>`;

function card(x, lane, inRow = false) {
  if (x.kind === "launch") {
    const [hue, tint] = HUES.claude;
    return `<article class="bcard fcard is-starting" draggable="true" data-lane="running" data-ws="${esc(x.ws)}"><div class="fcard-top"><span class="av av--xs" style="--hue: ${hue}; --tint: ${tint};">C</span><b>Claude</b><span class="where">laptop${inRow ? "" : ` · ${esc(x.ws)}`}</span><time>${ago(x.at)}</time></div><div class="bcard-t">${esc(x.title)}</div><p class="fcard-live"><span class="chip chip--off">Waits for laptop</span><span>starts when it's back</span></p></article>`;
  }
  const w = who(x);
  const unread = x.unread && lane !== "needs";
  const at = `<time class="${unread ? "time--unread" : ""}">${ago(x.updated)}</time>`;
  let body = "";
  if (lane === "needs") body = ask(x);
  else if (lane === "running") {
    const said = x.updates.at(-1) || x.text || `Working for ${worked(x.worked || NOW - Date.parse(x.started))}`;
    body = `<p class="fcard-live"><i class="pulse"></i><span>${esc(said)}</span></p>${x.worked && (x.updates.length || x.text) ? `<p class="fcard-sub">Working for ${worked(x.worked)}${x.loops ? ` · ${x.loops} loops` : ""}</p>` : ""}`;
  } else if (lane === "done") body = x.updates.length || x.text ? `<p class="fcard-say is-done">${I("check")}<span>${esc(x.updates.at(-1) || x.text)}</span></p>` : "";
  else body = x.text ? `<p class="fcard-say">${esc(x.updates.at(-1) || x.text)}</p>` : "";
  const ws = where(x).filter((w) => !inRow || w !== x.ws?.[0]);
  return `<article class="bcard fcard${lane === "needs" ? " is-needs" : ""}${unread ? " is-unread" : ""}${lane === "done" ? " is-finished" : ""}" draggable="true" data-lane="${lane}" data-ws="${esc(x.ws?.[0] || "")}">
<div class="fcard-top">${w.av}<b>${esc(w.name)}</b>${ws.length ? `<span class="where">${esc(ws.join(" · "))}</span>` : ""}${at}</div>
<a class="bcard-t" href="#">${esc(x.title)}</a>
${body}${prLine(x.pr)}${archiveBtn}</article>`;
}

// Which column a thread goes in: the Status filter's own words (pages.ts inFilter).
const laneOf = (x) => (x.kind === "launch" ? "running" : x.effective === "needs" ? "needs" : x.effective === "working" || x.effective === "waiting" ? "running" : FINISHED.has(x.title) || x.finished ? "done" : "idle");
const threads = items.filter((x) => x.kind === "thread" || x.kind === "launch");
const notOnBoard = items.length - threads.length;
const LANES = [
  ["needs", "Needs you", '<i class="fb-dot fb-dot--needs"></i>', "Nothing waits for you."],
  ["running", "Running", '<i class="fb-dot fb-dot--live"></i>', "Nothing running."],
  ["idle", "Idle", '<i class="fb-dot fb-dot--ring"></i>', "Nothing idle."],
  ["done", "Done", I("check"), "Drop a thread here when its work is done."],
];
const IDLE_CAP = 8;
function column([k, name, mark, none], list, { cap = true } = {}) {
  const shown = cap && k === "idle" ? list.slice(0, IDLE_CAP) : list;
  const more = list.length - shown.length;
  return `<section class="board-col fcol" data-board-lane="${k}"><h2 class="board-h"><span class="fb-mark">${mark}</span><span>${name}</span><span class="n">${list.length}</span></h2>
${shown.map((x) => card(x, k)).join("\n")}
${more ? `<button class="fcol-more" type="button">Show ${more} more</button>` : ""}<p class="board-empty">${list.length ? (k === "done" ? "Done this week. " + '<button class="link-btn" type="button">2 older</button>' : "") : none}</p></section>`;
}
const byLane = (list) => Object.fromEntries(LANES.map(([k]) => [k, list.filter((x) => laneOf(x) === k)]));
const all = byLane(threads);
const board = `<div class="board fboard" data-rows="none">${LANES.map((l) => column(l, all[l[0]])).join("\n")}</div>`;

// Rows by workspace: one row per workspace, its threads in the same four columns; a row folds under its name.
const WS_ORDER = ["platform", "dashy", ""];
const wsOf = (x) => (x.kind === "launch" ? "field-notes" : x.ws?.[0] || "");
const wsNames = [...new Set([...WS_ORDER, ...threads.map(wsOf)])].filter((w) => threads.some((x) => wsOf(x) === w));
const lanesHead = `<div class="flanes-head">${LANES.map(([k, name, mark]) => `<h2 class="board-h"><span class="fb-mark">${mark}</span><span>${name}</span><span class="n">${all[k].length}</span></h2>`).join("")}</div>`;
const rows = wsNames
  .map((w) => {
    const list = threads.filter((x) => wsOf(x) === w);
    const by = byLane(list);
    const needs = by.needs.length;
    return `<section class="frow${w === "" ? " is-folded" : ""}"><button class="frow-h" type="button">${I("down")}${I("folder")}<b>${w || "No workspace"}</b><span class="n">${list.length}</span>${needs ? `<span class="fb-n fb-n--sun">${needs} need you</span>` : ""}</button>
<div class="board fboard fboard--row">${LANES.map(([k]) => `<div class="board-col fcol" data-board-lane="${k}">${by[k].map((x) => card(x, k, true)).join("\n")}${by[k].length ? "" : '<p class="board-empty fcol-none">—</p>'}</div>`).join("")}</div></section>`;
  })
  .join("\n");
const swim = `<div class="fswim" data-rows="ws" hidden>${lanesHead}${rows}</div>`;

const counts = { all: threads.length, needs: all.needs.length };
const bar = (h) => {
  const i = h.indexOf('<div class="list-head');
  const j = h.indexOf("<article", i);
  return h
    .slice(i, j)
    .replace('<div class="fb-f fb-title"><button class="fb-opt" type="button" aria-haspopup="menu" aria-expanded="false" title="Your whole feed, or just what\'s on one page or in one group"><span>Feed</span></button></div>', `$&<span class="lh-n">${counts.all} threads</span>`)
    .replace(/<div class="fb-f fb-show">[\s\S]*$/, "");
};
const VIEWS = [
  ["cards", "Cards"],
  ["steps", "Compact"],
  ["board", "Board"],
  ["inbox", "Inbox"],
  ["image", "Pictures"],
  ["split", "Workbench"],
];
const viewMenu = `<div class="fb-f fb-show"><button class="fb-opt" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Show as Board" title="Board: show the feed as cards, compact rows, a board, inbox, pictures or a workbench" data-mock-menu>${I("board")}</button><div class="fb-menu" role="menu" aria-label="Show as" hidden><div class="fb-list">${VIEWS.map(([i, l]) => `<button class="fb-row fb-row--one${l === "Board" ? " is-on" : ""}" type="button" role="menuitemradio"><span class="fb-mark">${I(i)}</span><span class="fb-nm">${l}</span>${l === "Inbox" ? '<span class="fb-n">19</span>' : ""}<span class="fb-on">${l === "Board" ? I("check") : ""}</span></button>`).join("")}</div><div class="fb-foot fb-foot--rows"><span>Rows</span><button type="button" class="is-on" data-rows-pick="none">None</button><button type="button" data-rows-pick="ws">Workspace</button><button type="button" data-rows-pick="agent" disabled title="Not in the mock">Agent</button></div></div></div>`;

const STYLE = fs.readFileSync(path.join(HERE, "src/board.css"), "utf8");
const SCRIPT = fs.readFileSync(path.join(HERE, "src/board.js"), "utf8");

let h = dump;
h = h.replace('<link rel="stylesheet" href="/fonts/fonts.css">', '<link rel="stylesheet" href="../../web/fonts/fonts.css">');
h = h.replace('<link rel="stylesheet" href="/agentbook.css">', '<link rel="stylesheet" href="../../web/agentbook.css">');
h = h.replace('<link rel="stylesheet" href="/app.css">', () => `<link rel="stylesheet" href="src/app.css"><style>${STYLE}</style>`);
h = h.replace(/<title>[^<]*<\/title>/, "<title>Feed as a board (mock)</title>");
h = h.replace('class="shell feed-shell"', 'class="shell feed-shell is-board"');
// The demo's Install banner isn't part of this.
{
  const bi = h.indexOf('<div class="install-banner"');
  if (bi > 0) h = h.slice(0, bi) + h.slice(h.indexOf('<div class="shell', bi));
}
// The main column: the composer stays; the list becomes the bar and the board.
const mi = h.indexOf('<main class="feed">');
const mj = h.indexOf("</main>", mi);
const main = h.slice(mi, mj);
const composer = main.slice(main.indexOf("<div>"), main.indexOf('<div class="posts">'));
const newMain = `<main class="feed">${composer}<div class="posts">${bar(main)}${viewMenu}</div>
${board}
${swim}
</div></main>`;
h = h.slice(0, mi) + newMain + h.slice(mj + "</main>".length);
// The right column leaves: Needs you is the first column, as on the Tasks board.
h = h.replace(/<aside class="col-side rail">[\s\S]*?<\/aside>(?=\s*<\/div>)/, "");
h = h.replace("</body>", () => `<div class="fdrop" hidden>${I("archive")}<span>Drop here to archive</span></div><div class="mock-bar"><b>Mock</b><button type="button" class="is-on" data-rows-pick="none">Board</button><button type="button" data-rows-pick="ws">Rows by workspace</button><button type="button" data-mock-open>View menu</button></div><script>${SCRIPT}</script></body>`);
fs.writeFileSync(path.join(HERE, "board.html"), h);
console.log(`board.html: ${threads.length} threads (${LANES.map(([k]) => `${k} ${all[k].length}`).join(", ")}), ${notOnBoard} left out`);
