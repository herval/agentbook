// A canvas's viewer (canvas.ts): its index.html, the same for every canvas, which reads its canvas.json and frames each
// screen where that says. It's kept as one of the artifact's files, so a canvas downloaded, versioned or opened on a
// contact's agentbook is whole. Its first line marks it as ours, so a write puts the newest one in its place, and one
// an agent wrote of its own stays.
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
#stage{position:absolute;top:0;left:0;transform-origin:0 0}
.b{position:absolute}
.b iframe{display:block;width:100%;height:100%;border:0;border-radius:inherit;background:#fff;box-shadow:0 0 0 1px var(--line),0 6px 24px #0000001a;pointer-events:none}
.b.bare iframe{box-shadow:none;background:none}
.b button{position:absolute;inset:0;width:100%;height:100%;padding:0;border:0;border-radius:inherit;background:none;cursor:pointer}
.b button:hover,.b button:focus-visible{outline:calc(2px/var(--z)) solid #2f6feb;outline-offset:calc(3px/var(--z))}
.n{position:absolute;bottom:100%;left:0;width:100%;padding-bottom:calc(5px/var(--z));overflow:hidden;color:var(--soft);font-size:calc(12px/var(--z));text-overflow:ellipsis;white-space:nowrap}
.t{position:absolute;font-size:72px;font-weight:700;line-height:1.1;white-space:nowrap}
.s{position:absolute;padding:20px 22px;background:#fff0b3;color:#2b2616;font-size:18px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 4px 14px #0000001f}
.x{position:absolute;border:2px solid var(--soft);white-space:pre-wrap}
#tools{position:fixed;right:12px;bottom:12px;display:flex;gap:2px;padding:4px;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#tools button,#top button{min-width:44px;height:40px;padding:0 10px;border:0;border-radius:8px;background:none;font-weight:550;cursor:pointer}
#tools button:hover,#top button:hover{background:var(--bg)}
:is(#tools,#top,#pages) button:focus-visible{outline:2px solid #2f6feb;outline-offset:-2px}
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
<div id="view"><div id="stage"></div></div>
<div id="pages" role="group" aria-label="Pages"></div>
<div id="tools"><button id="out" aria-label="Zoom out">−</button><button id="fit">Fit</button><button id="in" aria-label="Zoom in">+</button></div>
<div id="one"><div id="top"><button id="back">← All</button><b id="name"></b><button id="prev" aria-label="The screen before">‹</button><button id="next" aria-label="The next screen">›</button></div><div id="hold"></div></div>
<p id="wrong"></p>
<script>{
const $ = (id) => document.getElementById(id);
const el = (tag, cls, into) => { const e = document.createElement(tag); e.className = cls; into.appendChild(e); return e; };
const num = (v, or) => (typeof v === "number" && isFinite(v) ? v : or);
const view = $("view"), stage = $("stage");
let z = 1, x = 0, y = 0, all = [], boards = [], notes = [], allNotes = [], pages = [], page = "", at = -1, open = null, moved = false;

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
const src = (b) => b.file.split("/").map(encodeURIComponent).join("/") + location.search;
const frame = (b, into, small) => { const f = el("iframe", "", into); f.title = titleOf(b); f.setAttribute("sandbox", "allow-scripts"); if (small) { f.loading = "lazy"; f.setAttribute("scrolling", "no"); } f.src = src(b); return f; };

const place = () => { stage.style.transform = "translate(" + x + "px," + y + "px) scale(" + z + ")"; stage.style.setProperty("--z", z); };
const fit = () => {
  const r = [...boards.map((b) => [b.x, b.y - 30, b.x + b.w, b.y + b.h]), ...[...stage.querySelectorAll("[data-note]")].map((e) => [e.offsetLeft, e.offsetTop, e.offsetLeft + e.offsetWidth, e.offsetTop + e.offsetHeight])];
  if (!r.length) return;
  const l = Math.min(...r.map((a) => a[0])), t = Math.min(...r.map((a) => a[1])), w = Math.max(...r.map((a) => a[2])) - l, h = Math.max(...r.map((a) => a[3])) - t;
  const top = pages.length > 1 ? 64 : 24;
  z = Math.min((innerWidth - 48) / w, (innerHeight - top - 72) / h, 1);
  x = (innerWidth - w * z) / 2 - l * z; y = top + (innerHeight - top - 72 - h * z) / 2 - t * z; place();
};
const zoom = (k, cx = innerWidth / 2, cy = innerHeight / 2) => { const n = Math.min(4, Math.max(0.03, z * k)); x = cx - (cx - x) * (n / z); y = cy - (cy - y) * (n / z); z = n; place(); };

const FILL = { gray: "#e5e7eb", red: "#ffd2cc", orange: "#ffddb0", yellow: "#fff0b3", green: "#d0f0cf", teal: "#c9efec", blue: "#d2e5ff", purple: "#e4daff", pink: "#ffd6ea" };
const INK = { gray: "#6b7280", red: "#d92d20", orange: "#c2540a", yellow: "#a16207", green: "#15803d", teal: "#0f766e", blue: "#1d4ed8", purple: "#6d28d9", pink: "#be185d" };
const SIZE = { s: 14, m: 18, l: 24, xl: 36, xxl: 56 };
const colour = (map, v) => map[v] || (/^#[0-9a-f]{3,8}$/i.test(String(v || "")) ? v : "");
const note = (n) => {
  const title = n.kind === "title1", sticky = !n.kind, box = ["rect", "oval", "section"].includes(n.kind);
  if (n.kind === "image" && n.src) { const i = el("img", "x", stage); i.style.border = "0"; i.alt = n.alt || ""; i.src = n.src; return put(i, n); }
  if (!title && !sticky && !box) return;
  const d = el("div", title ? "t" : sticky ? "s" : "x", stage);
  d.textContent = n.text || "";
  if (sticky && colour(FILL, n.fill)) d.style.background = colour(FILL, n.fill);
  if (colour(INK, n.color)) box ? (d.style.borderColor = colour(INK, n.color)) : (d.style.color = colour(INK, n.color));
  if (n.kind === "oval") d.style.borderRadius = "50%";
  if (n.kind === "section") d.style.borderStyle = "dashed";
  const px = num(n.size, SIZE[n.size]); if (px) d.style.fontSize = px + "px";
  if (n.bold) d.style.fontWeight = 700;
  if (n.italic) d.style.fontStyle = "italic";
  put(d, n);
  // A title is one line, smaller when its row is too short for it.
  if (title && n.maxW && d.offsetWidth > n.maxW) d.style.fontSize = Math.max(18, Math.floor((px || 72) * n.maxW / d.offsetWidth)) + "px";
};
const put = (d, n) => { d.dataset.note = ""; d.style.left = num(n.x, 0) + "px"; d.style.top = num(n.y, 0) + "px"; if (n.kind !== "title1") { if (n.w) d.style.width = n.w + "px"; else d.style.maxWidth = "420px"; if (n.h && n.kind) d.style.height = n.h + "px"; } };

const draw = () => {
  stage.textContent = "";
  const here = (o) => pages.length < 2 || (o.page || pages[0].id) === page;
  boards = all.filter(here); notes = allNotes.filter(here);
  for (const n of notes.filter((n) => n.kind === "section")) note(n);
  for (const b of boards) {
    const d = el("div", "b" + (b.frameless ? " bare" : ""), stage);
    Object.assign(d.style, { left: b.x + "px", top: b.y + "px", width: b.w + "px", height: b.h + "px", borderRadius: num(b.radius, 2) + "px" });
    el("div", "n", d).textContent = titleOf(b);
    const f = frame(b, d, true); f.tabIndex = -1;
    const k = el("button", "", d); k.setAttribute("aria-label", "Open " + titleOf(b)); k.onclick = () => moved || (location.hash = nameOf(b));
  }
  for (const n of notes.filter((n) => n.kind !== "section")) note(n);
  $("pages").textContent = "";
  if (pages.length > 1) for (const p of pages) { const b = el("button", "", $("pages")); b.textContent = p.name || p.id; b.setAttribute("aria-pressed", String(p.id === page)); b.onclick = () => { page = p.id; draw(); fit(); }; }
};

// The screen the address names, alone.
const size = () => { if (!open || at < 0) return; const b = all[at]; if (b.expand === "fill") return; const k = Math.min(1, (innerWidth - 32) / b.w); open.parentNode.style.cssText = "width:" + b.w * k + "px;height:" + b.h * k + "px"; open.style.cssText = "width:" + b.w + "px;height:" + b.h + "px;transform:scale(" + k + ")"; };
const show = () => {
  const name = decodeURIComponent(location.hash.slice(1)), i = all.findIndex((b) => nameOf(b) === name);
  if (i === at) return;
  at = i; $("one").classList.toggle("on", at >= 0);
  if (at < 0) { open = null; $("hold").textContent = ""; return; }
  $("name").textContent = titleOf(all[at]); document.title = titleOf(all[at]);
  $("hold").className = all[at].expand === "fill" ? "fill" : "";
  $("hold").textContent = ""; open = frame(all[at], el("div", "", $("hold"))); size(); open.focus();
};
const go = (d) => { const list = boards.includes(all[at]) ? boards : all; location.hash = nameOf(list[(list.indexOf(all[at]) + d + list.length) % list.length]); };
$("in").onclick = () => zoom(1.25); $("out").onclick = () => zoom(0.8); $("fit").onclick = fit;
$("back").onclick = () => (location.hash = ""); $("prev").onclick = () => go(-1); $("next").onclick = () => go(1);
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (at >= 0) { if (e.key === "Escape") location.hash = ""; else if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); return; }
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
addEventListener("resize", () => (at >= 0 ? size() : fit()));

// What its screens say comes here: a link or a question goes on to agentbook, and the open one going to another
// screen is the address going there. agentbook's theme goes to them as it changes.
addEventListener("message", (e) => {
  const m = e.data; if (!m || m.agentbook !== 1) return;
  if (e.source === parent) { if (m.type === "go" && typeof m.at === "string") location.hash = nameOf({ file: m.at }); if (m.type === "theme") for (const f of document.querySelectorAll("iframe")) f.contentWindow.postMessage(m, "*"); return; }
  const from = [...document.querySelectorAll("iframe")].find((f) => f.contentWindow === e.source);
  if (!from || !window.agentbook) return;
  if (m.type === "open") agentbook.open(m.url);
  if (m.type === "ask") agentbook.ask(m.text);
  if (m.type === "ready" && from === open && typeof m.at === "string") {
    const i = all.findIndex((b) => b.file === m.at);
    if (i < 0 || i === at) return;
    at = i; $("name").textContent = titleOf(all[i]); document.title = titleOf(all[i]); size();
    history.replaceState(null, "", "#" + encodeURIComponent(nameOf(all[i]))); dispatchEvent(new HashChangeEvent("hashchange"));
  }
});
fetch("canvas.json").then((r) => r.json()).then((c) => {
  read(c); draw(); fit();
  if (!location.hash && c.launch && c.launch.view === "focused" && c.launch.file) history.replaceState(null, "", "#" + encodeURIComponent(nameOf({ file: c.launch.file })));
  show();
}).catch(() => ($("wrong").textContent = "Its canvas.json didn't load."));
}</script></body></html>
`;
