// A canvas's viewer (canvas.ts): its index.html, the same for every canvas, which reads its canvas.json and frames each
// screen where that says. It's kept as one of the artifact's files, so a canvas downloaded, versioned or opened on a
// contact's agentbook is whole. Its first line marks it as ours, so the server can use the current viewer even for a
// canvas saved before a fix. An index an agent wrote stays as written.
//
// In it: drag to pan, pinch or ⌘-scroll to zoom, Fit. A click opens a screen alone, at its own #name, where it works
// (its links go to the other screens); ← and → go to the ones beside it, Esc back to all. What a screen asks of
// agentbook (a link to the web, a question for its agents) comes to this page first, which passes it on.

export const VIEWER_MARK = "<!-- agentbook's canvas viewer -->";
export const isViewer = (html: string): boolean => html.startsWith(VIEWER_MARK);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

export const canvasViewer = (title: string): string => `${VIEWER_MARK}
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title || "Canvas")}</title>
<style>
:root{color-scheme:light;--bg:#eceef1;--dot:#d3d7dd;--ink:#1c2128;--soft:#59636e;--card:#fff;--line:#cfd4db;--on:#1c2128;--on-ink:#fff}
:root[data-theme=dark]{color-scheme:dark;--bg:#16191d;--dot:#282d34;--ink:#e6e9ed;--soft:#9aa4b0;--card:#22272e;--line:#39414b;--on:#e6e9ed;--on-ink:#16191d}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
button{font:inherit;color:inherit}
#view{position:fixed;inset:0;overflow:hidden;touch-action:none;cursor:grab;background-image:radial-gradient(var(--dot) 1px,transparent 1px);background-size:24px 24px}
#view.drag{cursor:grabbing}
#list{position:fixed;inset:12px 12px 72px;overflow:auto}
#list.paged{top:66px}
#list button{display:flex;align-items:center;gap:12px;width:100%;min-height:48px;padding:12px 16px;background:var(--card);border:0;border-bottom:1px solid var(--line);text-align:left;overflow-wrap:anywhere;font-size:16px;cursor:pointer}
#list button:first-child{border-radius:12px 12px 0 0}
#list button:last-child{border:0;border-radius:0 0 12px 12px}
#list button::after{content:"";flex:none;width:7px;height:7px;border:solid var(--soft);border-width:1.5px 1.5px 0 0;transform:rotate(45deg);margin-left:auto}
#list button:active{background:var(--line)}
#list:not([hidden])~#tools button:not(#mode){display:none}
#stage{position:absolute;top:0;left:0;transform-origin:0 0}
.b{position:absolute}
.b.empty{background:var(--card);outline:calc(1px/var(--z)) solid var(--line)}
.b.empty .n{top:50%;bottom:auto;transform:translateY(-50%);max-height:100%;padding:0 6%;text-align:center}
.b iframe{display:block;width:100%;height:100%;border:0;border-radius:inherit;background:#fff;box-shadow:0 0 0 1px var(--line),0 6px 24px #0000001a;pointer-events:none}
.b.bare iframe{box-shadow:none;background:none}
.b button{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;border-radius:inherit;background:none;cursor:pointer}
.b button:hover,.b button:focus-visible{outline:calc(2px/var(--z)) solid #2f6feb;outline-offset:calc(3px/var(--z))}
.n{position:absolute;bottom:100%;left:0;width:100%;padding-bottom:calc(5px/var(--z));overflow:hidden;color:var(--soft);font-size:calc(12px/var(--z));text-overflow:ellipsis;white-space:nowrap}
.t{position:absolute;font-size:72px;font-weight:650;line-height:1.1;white-space:nowrap}
.s,.x{position:absolute;font-size:18px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}
.s{width:220px;padding:20px 22px;background:#fff1ab;color:#233037;box-shadow:0 4px 14px #0000001f}
.x{width:220px;min-height:120px;border:2px solid;display:grid;place-items:center}
.x.section{display:block;padding:12px;border-style:dashed}
.x.oval{border-radius:50%}
img.x{display:block;min-height:0;border:0;object-fit:contain}
#tools{position:fixed;right:12px;bottom:12px;display:flex;gap:2px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#tools button,#top button{min-width:44px;height:40px;padding:0 10px;border:0;border-radius:8px;background:none;font-weight:550;cursor:pointer}
#tools button:hover,#top button:hover{background:var(--bg)}
:is(#tools,#top,#pages,#list) button:focus-visible{outline:2px solid #2f6feb;outline-offset:-2px}
#pages{position:fixed;top:12px;left:12px;display:flex;gap:2px;max-width:calc(100% - 24px);padding:4px;overflow-x:auto;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#pages:empty{display:none}
#pages button{flex:none;height:32px;padding:0 12px;border:0;border-radius:8px;background:none;font-weight:550;cursor:pointer}
#pages button[aria-pressed=true]{background:var(--on);color:var(--on-ink)}
#one{position:fixed;inset:0;display:none;flex-direction:column;background:var(--bg)}
#one.on{display:flex}
#top{display:flex;align-items:center;gap:4px;padding:4px 8px;border-bottom:1px solid var(--line);background:var(--card)}
#top b{flex:1;min-width:0;padding:0 4px;overflow:hidden;font-weight:600;text-overflow:ellipsis;white-space:nowrap}
#hold{flex:1;min-height:0;padding:16px;overflow:auto}
#hold div{margin:0 auto}
#hold iframe{display:block;border:0;background:#fff;transform-origin:0 0;box-shadow:0 0 0 1px var(--line)}
#hold.fill{padding:0;overflow:hidden}
#hold.fill div,#hold.fill iframe{width:100%;height:100%;box-shadow:none}
#wrong{position:fixed;inset:0;display:grid;place-items:center;padding:24px;color:var(--soft);text-align:center}
#wrong:empty{display:none}
</style></head><body>
<div id="overview">
<div id="view"><div id="stage"></div></div>
<div id="list" hidden></div>
<div id="pages" role="group" aria-label="Pages"></div>
<div id="tools"><button id="mode" hidden></button><button id="out" aria-label="Zoom out">−</button><button id="fit">Fit</button><button id="in" aria-label="Zoom in">+</button></div>
</div>
<div id="one"><div id="top"><button id="back">← All</button><b id="name"></b><button id="prev" aria-label="The screen before">‹</button><button id="next" aria-label="The next screen">›</button></div><div id="hold"></div></div>
<p id="wrong"></p>
<script>{
const $ = (id) => document.getElementById(id);
const el = (tag, cls, into) => { const e = document.createElement(tag); e.className = cls; into.appendChild(e); return e; };
const num = (v, or) => (typeof v === "number" && isFinite(v) ? v : or);
const view = $("view"), stage = $("stage"), list = $("list"), title = document.title;
// A landscape phone can have a wide viewport and report a fine pointer inside a frame.
const phone = matchMedia("(max-width: 720px), (max-width: 960px) and (max-height: 480px), (pointer: coarse)");
const previewLimit = 2;
let z = 1, x = 0, y = 0, all = [], boards = [], notes = [], allNotes = [], pages = [], page = "", at = -1, open = null, moved = false;
let compact = null, cards = [], pending = 0;

// canvas.json, either shape: boards, order and notes by name, or artboards and annotations as lists.
const read = (c) => {
  const said = Array.isArray(c.artboards) ? c.artboards.map((b) => [b.file, b]) : [...new Set([...(c.order || []), ...Object.keys(c.boards || {})])].filter((f) => c.boards[f]).map((f) => [f, c.boards[f]]);
  let next = 0;
  all = said.filter(([f]) => f).map(([file, b]) => { const r = { ...b, file, x: num(b.x, next), y: num(b.y, 0), w: num(b.w, 1280), h: num(b.h, 800) }; next = Math.max(next, r.x + r.w + 80); return r; });
  allNotes = (c.annotations || Object.values(c.notes || {})).filter((n) => n && typeof n === "object");
  pages = (c.pages || []).filter((p) => p && p.id);
  page = (c.launch && c.launch.page) || (pages[0] && pages[0].id) || "";
};
const nameOf = (b) => b.file.replace(/(\\.dc)?\\.html?$/i, "");
const titleOf = (b) => { const s = b.title || nameOf(b).split("/").pop().replace(/[-_]+/g, " ").trim() || b.file; return b.title ? s : s[0].toUpperCase() + s.slice(1); };
const src = (b) => {
  const query = new URLSearchParams(location.search);
  const theme = document.documentElement.dataset.theme;
  if (theme) query.set("theme", theme);
  return b.file.split("/").map(encodeURIComponent).join("/") + (query.size ? "?" + query : "");
};
const frame = (b, into, small) => { const f = el("iframe", "", into); f.title = titleOf(b); f.setAttribute("sandbox", "allow-scripts"); if (small) { f.loading = "lazy"; f.setAttribute("scrolling", "no"); } f.src = src(b); return f; };

// Fit puts every board in view, so even "lazy" frames start all their scripts at once. On a phone, only preview
// boards big enough to see, at most two, and wait for the pan or pinch to settle before starting another.
const visibleArea = (b) => {
  const l = x + b.x * z, t = y + b.y * z;
  const w = Math.min(innerWidth, l + b.w * z) - Math.max(0, l);
  const h = Math.min(innerHeight, t + b.h * z) - Math.max(0, t);
  return Math.max(0, w) * Math.max(0, h);
};
const previews = () => {
  clearTimeout(pending);
  let wanted = cards;
  if (at >= 0) wanted = [];
  else if (compact) {
    for (const card of cards) card.area = visibleArea(card.board);
    wanted = cards.filter((c) => c.area >= 120 * 80).sort((a, b) => b.area - a.area).slice(0, previewLimit);
  }
  for (const c of cards) if (c.frame && !wanted.includes(c)) {
    c.frame.remove(); c.frame = null; c.node.classList.add("empty");
  }
  for (const c of wanted) if (!c.frame) {
    c.frame = frame(c.board, c.node, true); c.frame.tabIndex = -1; c.node.classList.remove("empty");
  }
};
const place = () => {
  stage.style.transform = "translate(" + x + "px," + y + "px) scale(" + z + ")"; stage.style.setProperty("--z", z);
  if (compact) { clearTimeout(pending); pending = setTimeout(previews, 150); }
};
const fit = () => {
  titles();
  const r = [...boards.map((b) => [b.x, b.y - 30, b.x + b.w, b.y + b.h]), ...[...stage.querySelectorAll("[data-note]")].map((e) => [e.offsetLeft, e.offsetTop, e.offsetLeft + e.offsetWidth, e.offsetTop + e.offsetHeight])];
  if (!r.length) return;
  const l = Math.min(...r.map((a) => a[0])), t = Math.min(...r.map((a) => a[1])), w = Math.max(...r.map((a) => a[2])) - l, h = Math.max(...r.map((a) => a[3])) - t;
  const top = pages.length > 1 ? 64 : 24;
  z = Math.min((innerWidth - 48) / w, (innerHeight - top - 72) / h, 1);
  x = (innerWidth - w * z) / 2 - l * z; y = top + (innerHeight - top - 72 - h * z) / 2 - t * z; place();
};
const zoom = (k, cx = innerWidth / 2, cy = innerHeight / 2) => { const n = Math.min(4, Math.max(0.03, z * k)); x = cx - (cx - x) * (n / z); y = cy - (cy - y) * (n / z); z = n; place(); };

// The notes, as the editor has them (@open-relics/react's canvas.tsx and colors.ts; test/artifact-edit-ui.ts compares both).
const FILL = { white: "#ffffff", gray: "#e4e8ea", red: "#ffd5ce", orange: "#ffdcbb", yellow: "#fff0a3", peach: "#ffdccb", pink: "#ffdaec", green: "#c6efd7", teal: "#c6efef", blue: "#cfdefd", purple: "#e3d7fb" };
const INK = { ink: "#243336", blue: "#2358a7", green: "#186245", purple: "#7444ab", terracotta: "#a74932", red: "#a43836", gray: "#5c686c", orange: "#98511b", yellow: "#7a5f0a", teal: "#10696d", pink: "#a03a72" };
const SIZE = { s: 14, m: 18, l: 24, xl: 36, xxl: 56 };
const colour = (map, v) => typeof v !== "string" ? "" : /^#[0-9a-f]{3,8}$/i.test(v) ? v : Object.hasOwn(map, v) ? map[v] : "";
const more = (v) => (num(v, 0) > 0 ? v : 0);
const note = (n) => {
  const title = n.kind === "title1", sticky = !n.kind || n.kind === "sticky", box = ["rect", "oval", "section"].includes(n.kind);
  const picture = n.kind === "image" && n.src;
  if (!title && !sticky && !box && !picture) return;
  const d = el(picture ? "img" : "div", title ? "t" : sticky ? "s" : "x " + n.kind, stage);
  const s = d.style, px = more(n.size) || (Object.hasOwn(SIZE, n.size) ? SIZE[n.size] : 0);
  d.dataset.note = "";
  Object.assign(s, { left: num(n.x, 0) + "px", top: num(n.y, 0) + "px" });
  if (!title && more(n.w)) s.width = n.w + "px";
  if (!title && more(n.h)) s[sticky ? "minHeight" : "height"] = n.h + "px";
  if (picture) return void ((d.alt = n.alt || ""), (d.src = n.src));
  d.textContent = n.text || "";
  s.background = colour(FILL, n.fill);
  s.color = colour(INK, n.color);
  // On a dark ground, what has none of its own is lighter.
  if (s.color && !sticky && !s.background) s.color = "light-dark(" + s.color + ", color-mix(in oklab, " + s.color + " 42%, #fff))";
  if (!sticky && s.background && !s.color) s.color = "#233037";
  if (px) s.fontSize = px + "px";
  if (n.bold) s.fontWeight = 650;
  if (n.italic) s.fontStyle = "italic";
  if (title && (more(n.w) || more(n.maxW))) d.dataset.row = more(n.w) || n.maxW;
};
// A title is one line, smaller when its row is too short for it. Until this page is laid out it has no width: the next fit sees to it.
const titles = () => {
  for (const d of stage.querySelectorAll("[data-row]")) {
    const { offsetWidth: w, dataset: { row } } = d;
    if (!w) continue;
    if (w > row) d.style.fontSize = Math.max(8, Math.floor(parseFloat(getComputedStyle(d).fontSize) * row / w)) + "px";
    delete d.dataset.row;
  }
};

const select = () => {
  const on = (o) => (pages.some((p) => p.id === o.page) ? o.page : pages[0].id);
  const here = (o) => pages.length < 2 || on(o) === page;
  boards = all.filter(here); notes = allNotes.filter(here);
};
const compactPage = () => phone.matches && boards.length > previewLimit;
const draw = (asList = true) => {
  clearTimeout(pending);
  stage.textContent = ""; list.textContent = ""; cards = [];
  compact = compactPage();
  view.hidden = compact && asList;
  list.hidden = !view.hidden;
  $("mode").hidden = !compact; $("mode").textContent = list.hidden ? "List" : "Canvas";
  $("pages").textContent = "";
  if (pages.length > 1) for (const p of pages) {
    const b = el("button", "", $("pages")); b.textContent = p.name || p.id;
    b.setAttribute("aria-pressed", String(p.id === page));
    b.onclick = () => { page = p.id; select(); draw(); };
  }
  if (!list.hidden) {
    list.classList.toggle("paged", pages.length > 1);
    for (const b of boards) {
      const k = el("button", "", list); k.textContent = titleOf(b);
      k.setAttribute("aria-label", "Open " + titleOf(b)); k.onclick = () => (location.hash = nameOf(b));
    }
    list.scrollTop = 0;
    return;
  }
  for (const n of notes.filter((n) => n.kind === "section")) note(n);
  for (const b of boards) {
    const d = el("div", "b empty" + (b.frameless ? " bare" : ""), stage);
    Object.assign(d.style, { left: b.x + "px", top: b.y + "px", width: b.w + "px", height: b.h + "px", borderRadius: num(b.radius, 2) + "px" });
    el("div", "n", d).textContent = titleOf(b);
    cards.push({ board: b, node: d });
    const k = el("button", "", d); k.setAttribute("aria-label", "Open " + titleOf(b)); k.onclick = () => moved || (location.hash = nameOf(b));
  }
  for (const n of notes.filter((n) => n.kind !== "section")) note(n);
  fit(); previews();
};

// The screen the address names, alone.
const size = () => {
  if (!open) return;
  const b = all[at];
  $("hold").classList.toggle("fill", b.expand === "fill");
  if (b.expand === "fill") { open.parentNode.style.cssText = open.style.cssText = ""; return; }
  const k = Math.min(1, (innerWidth - 32) / b.w);
  open.parentNode.style.cssText = "width:" + b.w * k + "px;height:" + b.h * k + "px";
  open.style.cssText = "width:" + b.w + "px;height:" + b.h + "px;transform:scale(" + k + ")";
};
const current = () => {
  $("name").textContent = document.title = open.title = titleOf(all[at]);
  size();
};
const show = () => {
  if (!all.length) return;
  const name = decodeURIComponent(location.hash.slice(1)), i = all.findIndex((b) => nameOf(b) === name);
  if (i === at && i >= 0) return;
  at = i; $("one").classList.toggle("on", at >= 0); $("overview").hidden = at >= 0;
  open = null; $("hold").textContent = "";
  if (at < 0) {
    document.title = title;
    if (compact !== compactPage()) draw();
    else previews();
    return;
  }
  // Release the overview frames before starting the selected screen. A direct link skips draw altogether.
  previews();
  open = frame(all[at], el("div", "", $("hold"))); current(); open.focus();
};
const go = (d) => { const list = boards.includes(all[at]) ? boards : all; location.hash = nameOf(list[(list.indexOf(all[at]) + d + list.length) % list.length]); };
$("in").onclick = () => zoom(1.25); $("out").onclick = () => zoom(0.8); $("fit").onclick = fit;
$("mode").onclick = () => draw(list.hidden);
$("back").onclick = () => (location.hash = ""); $("prev").onclick = () => go(-1); $("next").onclick = () => go(1);
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (at >= 0) { if (e.key === "Escape") location.hash = ""; else if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); return; }
  if (!list.hidden) return;
  if (e.key === "+" || e.key === "=") zoom(1.25); else if (e.key === "-") zoom(0.8); else if (e.key === "0") fit();
});

// A drag pans, two fingers zoom, and a press that didn't move is a click on a screen.
const down = new Map();
view.addEventListener("pointerdown", (e) => { down.set(e.pointerId, e); if (down.size === 1) moved = false; view.classList.add("drag"); });
addEventListener("pointermove", (e) => {
  const a = down.get(e.pointerId); if (!a) return;
  const o = [...down.values()].find((p) => p.pointerId !== e.pointerId);
  if (o) { const was = Math.hypot(a.clientX - o.clientX, a.clientY - o.clientY), now = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY); zoom(now / Math.max(1, was), (e.clientX + o.clientX) / 2, (e.clientY + o.clientY) / 2); moved = true; }
  else if (moved || Math.hypot(e.clientX - a.clientX, e.clientY - a.clientY) > 4) { moved = true; x += e.clientX - a.clientX; y += e.clientY - a.clientY; place(); }
  else return;
  down.set(e.pointerId, e);
});
for (const t of ["pointerup", "pointercancel"]) addEventListener(t, (e) => { down.delete(e.pointerId); if (!down.size) view.classList.remove("drag"); });
view.addEventListener("wheel", (e) => { e.preventDefault(); if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY / 200), e.clientX, e.clientY); else { x -= e.deltaX; y -= e.deltaY; place(); } }, { passive: false });
addEventListener("hashchange", show);
const resize = () => {
  if (!all.length) return;
  if (at >= 0) size();
  else if (compact !== compactPage()) draw();
  else if (list.hidden) fit();
};
addEventListener("resize", resize);
phone.addEventListener("change", resize);

// What its screens say comes here: a link or a question goes on to agentbook, and the open one going to another
// screen is the address going there. agentbook's theme goes to them as it changes.
addEventListener("message", (e) => {
  const m = e.data; if (!m || (m.relic !== 1 && m.agentbook !== 1)) return;
  if (e.source === parent) { if (m.type === "go" && typeof m.at === "string") location.hash = nameOf({ file: m.at }); if (m.type === "theme") for (const f of document.querySelectorAll("iframe")) f.contentWindow.postMessage(m, "*"); return; }
  const from = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === e.source);
  if (!from || !window.agentbook) return;
  if (m.type === "open") agentbook.open(m.url);
  if (m.type === "ask") agentbook.ask(m.text);
  if (m.type === "ready" && from === open && typeof m.at === "string") {
    const i = all.findIndex((b) => b.file === m.at);
    if (i < 0 || i === at) return;
    at = i; current();
    history.replaceState(null, "", "#" + encodeURIComponent(nameOf(all[i]))); dispatchEvent(new HashChangeEvent("hashchange"));
  }
});
fetch("canvas.json").then((r) => r.json()).then((c) => {
  read(c); select();
  if (!location.hash && c.launch && c.launch.view === "focused" && c.launch.file) history.replaceState(null, "", "#" + encodeURIComponent(nameOf({ file: c.launch.file })));
  show();
}).catch(() => ($("wrong").textContent = "canvas.json didn't load."));
}</script></body></html>
`;
