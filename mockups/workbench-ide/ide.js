{
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  // The bottom panel's toggle, which the app has no icon for yet.
  ICONS.bottom = '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 14.5h17"/>';
  const I = (n, cls = "") => `<svg class="i${cls ? ` ${cls}` : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ""}</svg>`;
  const birdSrc = (id) => "data:image/svg+xml," + encodeURIComponent(BIRDS[id] || BIRDS.avocet);
  const bird = (id, cls = "bird") => `<img class="${cls}" src="${birdSrc(id)}" alt="">`;
  const NOW = Date.now();
  const clock = (min) => new Date(NOW - min * 6e4).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const ago = (min) => (min < 1 ? "now" : min < 60 ? `${min}m` : `${Math.round(min / 60)}h`);
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;
  const T = (id) => THREADS.find((t) => t.id === id);
  // When a block of a conversation was, in minutes ago: its last number (a live step ends with how long it's run).
  const when = (b) => (b[0] === "live" ? b[2] : b.at(-1));
  const ws = (id) => WORKSPACES.find((w) => w.id === id);
  const pm = (a, d) => `<span class="pm">${a ? `<span class="add">+${a.toLocaleString()}</span>` : ""}${d ? `<span class="del">−${d.toLocaleString()}</span>` : ""}</span>`;
  const local = (t) => !!t.ws && t.agent !== "Codex";
  const FOLDERS = { dashy: "~/dev/dashy", platform: "~/dev/platform" };

  // Each thread's changes, counted from its files, and what the last turn changed (avocet's first two turns changed
  // the stylesheet, the app and the server; its last, the rest).
  const EARLY = ["plugin/ui/embed.css", "plugin/ui/app.js", "plugin/server/server.mjs"];
  const changesOf = (id, scope) => (CHANGES[id] || []).filter((f) => scope !== "turn" || id !== "avocet" || !EARLY.includes(f[0]));
  for (const t of THREADS) {
    const all = changesOf(t.id, "session");
    if (!all.length) continue;
    t.files = all.length;
    t.add = all.reduce((n, f) => n + f[2], 0);
    t.del = all.reduce((n, f) => n + f[3], 0);
  }
  const SAID = {
    quail: ["make a widget w/ an embedded iframe / html", "On it. Two kinds: a web page by URL, and HTML I write myself. Both run in a **sandbox**, so a page can't touch the dash."],
    petrel: ["list widgets should be bullet lists, not a table", "Lists show as bullets now, with the count beside each."],
    egret: ["the orders page takes 6s to load. why?", "Looking at the queries the page makes first."],
    shelduck: ["the login page loops after a password reset", "Reading the session code."],
    dunlin: ["what's in the Ledgerly renewal that I should care about?", "3 clauses of 41 matter; one means deciding by Sep 1."],
    heron: ["build the menubar popover for tinyshop", "The popover is built. Which menubar icon for tinyshop?"],
  };
  const convoOf = (id) => {
    if (CONVOS[id]) return CONVOS[id];
    const t = T(id);
    const [you, said] = SAID[id] || [t.title.toLowerCase(), t.ask || `${t.title}: done.`];
    return [["you", you, t.min + 14], ["steps", [["read", "README.md"], ["search", "“" + t.title.split(" ")[1] + "”", "3 results"]], t.min + 13], ["agent", said, t.min], ...(t.state === "live" ? [["live", "Read the code", t.min, "1m 10s"]] : [])];
  };

  // ---------- state ----------
  const kept = (() => { try { return JSON.parse(localStorage.getItem("wb-ide") || "{}"); } catch { return {}; } })();
  const hash = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
  const S = {
    theme: "cutout", dark: false, chat: "editor", view: "threads", side: true, aux: true, panel: true, ptab: "terminal", big: false,
    tabs: [{ k: "t", id: "avocet" }, { k: "t", id: "finch" }], on: 0, peek: -1, folded: [], open: {}, scope: "session", q: "", shut: {}, drafts: {},
    ...kept,
  };
  if (hash.theme) S.theme = hash.theme;
  if (hash.dark) S.dark = hash.dark === "1";
  if (hash.chat) S.chat = hash.chat;
  if (hash.view) S.view = hash.view;
  if (hash.ptab) S.ptab = hash.ptab;
  if (hash.aux) S.aux = hash.aux === "1";
  if (hash.open) {
    S.tabs = hash.open.split(",").map((x) => (x.includes(":") ? { k: "f", id: x.split(":")[0], path: x.split(":")[1] } : { k: S.chat === "side" ? "o" : "t", id: x }));
    S.on = Number(hash.on || 0);
  }
  // On a phone (640px and under) the side bar and the details are drawers, and the panel a sheet from the bottom: which
  // is open is the phone's alone, not kept.
  const PHONE = matchMedia("(max-width: 640px)");
  const phone = () => PHONE.matches;
  const M = { drawer: hash.drawer || null, sheet: hash.sheet === "1", big: false };
  if (phone() && S.shut.outline === undefined) S.shut.outline = true;
  const save = () => { const { drafts, q, ...rest } = S; try { localStorage.setItem("wb-ide", JSON.stringify(rest)); } catch {} };
  if (!S.tabs.length) S.on = 0;
  const tab = () => S.tabs[S.on] || null;
  const cur = () => (tab() ? T(tab().id) : null);

  // ---------- theme ----------
  function applyTheme() {
    const th = THEMES.find((x) => x.id === S.theme) || THEMES[1];
    const v = th[S.dark ? "dark" : "light"];
    const root = document.documentElement.style;
    for (const [k, val] of Object.entries(v)) root.setProperty(`--${k}`, String(val).replace('url("./themes/', 'url("../../web/themes/'));
    root.setProperty("--mark", `url("../../web/themes/art/${th.id}.svg")`);
    document.documentElement.style.colorScheme = S.dark ? "dark" : "light";
  }

  // ---------- the rail of threads ----------
  const groups = () => WORKSPACES.map((w) => {
    const list = THREADS.filter((t) => t.ws === w.id);
    const rank = (t) => ({ needs: 0, live: 1, idle: 2, done: 3 })[t.state] + (t.unread && t.state === "idle" ? -0.5 : 0);
    return { ...w, list: list.sort((a, b) => rank(a) - rank(b) || a.min - b.min) };
  });
  const shownRows = () => groups().flatMap((g) => (S.folded.includes(g.id) ? [] : g.list.map((t) => t.id)));
  const prMark = (t) => (t.pr ? `<span class="prm${t.pr.state === "merged" ? " prm--merged" : ""}">#${t.pr.n}</span>` : "");
  const threadRow = (t) => {
    const on = cur()?.id === t.id;
    return `<button class="row${on ? " is-on" : ""}${t.unread ? " is-unread" : ""}" type="button" data-open="${t.id}" title="${esc(t.title)}">
      <i class="st st--${t.state}"></i><span class="t">${t.pinned ? I("pin", "pin") : ""}${esc(t.title)}</span><span class="m">${prMark(t)}${ago(t.min)}</span>
      ${t.state === "needs" ? `<span class="q">${esc(t.ask)}</span>` : ""}</button>`;
  };
  function sideThreads() {
    const t = cur();
    const outline = t ? outlineOf(t) : [];
    return `<div class="sb-h"><h2>Threads</h2>
        <button class="ib" type="button" data-act="new" title="New thread" aria-label="New thread">${I("pencil")}</button>
        <button class="ib" type="button" title="Group" aria-label="Group">${I("cards")}</button>
        <button class="ib" type="button" data-act="fold-all" title="Fold all" aria-label="Fold all">${I("minus")}</button></div>
      <div class="sb-body">
        ${groups().map((g) => `<div class="grp-box"><button class="grp${S.folded.includes(g.id) ? " is-shut" : ""}" type="button" data-fold="${g.id}">${I("caret", "tw")}${I(g.id ? "folder" : "file", "i--s")}<span>${esc(g.name)}</span>
          ${g.list.filter((x) => x.state === "needs").length ? `<span class="n n--sun">${g.list.filter((x) => x.state === "needs").length}</span>` : `<span class="n">${g.list.length}</span>`}</button>
          ${S.folded.includes(g.id) ? "" : g.list.map(threadRow).join("")}</div>`).join("")}
      </div>
      ${t ? `<section class="sec outline${S.shut.outline ? " is-shut" : ""}" style="flex:none;max-height:38%;display:flex;flex-direction:column">
        <button class="sec-h" type="button" data-shut="outline">${I("caret")}Outline<span class="n">${outline.length}</span></button>
        <div class="sec-b" style="overflow:auto">${outline.map(([i, kind, text]) => `<button class="row" type="button" data-jump="${i}" style="padding-left:22px"><span style="color:var(--ink-3)">${kind === "you" ? "›" : I("check", "i--s")}</span><span class="t">${esc(text)}</span><span class="m">${clock(when(convoOf(t.id)[i]))}</span></button>`).join("")}</div>
      </section>` : ""}`;
  }
  // What a thread's outline lists: your messages, and what the agent said after each.
  const outlineOf = (t) => convoOf(t.id).map((b, i) => [i, b[0], b[1]]).filter(([, k]) => k === "you" || k === "agent").map(([i, k, s]) => [i, k, String(s).replace(/`/g, "")]);

  // ---------- changes, as a tree ----------
  function sideChanges() {
    const t = cur();
    const files = t ? changesOf(t.id, S.scope) : [];
    const dirs = [...new Set(files.map((f) => f[0].includes("/") ? f[0].slice(0, f[0].lastIndexOf("/")) : ""))].sort();
    const add = files.reduce((n, f) => n + f[2], 0), del = files.reduce((n, f) => n + f[3], 0);
    const openPath = tab()?.k === "f" ? tab().path : "";
    return `<div class="sb-h"><h2>Changes</h2><button class="ib" type="button" title="Fold all" aria-label="Fold all" data-act="fold-dirs">${I("minus")}</button></div>
      <div class="sb-body">
        ${t && t.files ? `<div class="seg" role="tablist"><button type="button" class="${S.scope === "turn" ? "is-on" : ""}" data-scope="turn">Last turn</button><button type="button" class="${S.scope === "session" ? "is-on" : ""}" data-scope="session">Whole thread</button></div>
          <div class="branch">${I("branch", "i--s")}${esc(t.branch)}${pm(add, del)}</div>
          ${dirs.map((d) => {
            const shut = S.shut[`dir:${t.id}:${d}`];
            return `<button class="row row--file row--dir${shut ? " is-shut" : ""}" type="button" data-shut="dir:${t.id}:${d}" style="--depth:0;padding-left:10px">${I("caret", "tw")}<span class="t">${esc(d || t.ws)}</span><span class="m">${files.filter((f) => (f[0].includes("/") ? f[0].slice(0, f[0].lastIndexOf("/")) : "") === d).length}</span></button>
            ${shut ? "" : files.filter((f) => (f[0].includes("/") ? f[0].slice(0, f[0].lastIndexOf("/")) : "") === d).map((f) => `<button class="row row--file${openPath === f[0] ? " is-on" : ""}" type="button" data-file="${esc(f[0])}" style="--depth:1">${I("file", "i--s")}<span class="t">${esc(f[0].split("/").pop())}</span><span class="m">${pm(f[2], f[3])}<span class="fs fs--${f[1]}">${f[1]}</span></span></button>`).join("")}`;
          }).join("")}` : `<p class="empty">No changes.</p>`}
      </div>`;
  }
  function sideSearch() {
    const q = S.q.trim().toLowerCase();
    const hits = q ? THREADS.filter((t) => t.title.toLowerCase().includes(q) || convoOf(t.id).some((b) => typeof b[1] === "string" && b[1].toLowerCase().includes(q))) : [];
    return `<div class="sb-h"><h2>Search</h2></div>
      <label class="find">${I("search", "i--s")}<input id="sq" value="${esc(S.q)}" placeholder="Search threads" aria-label="Search threads"></label>
      <div class="sb-body">${q ? (hits.length ? hits.map(threadRow).join("") : `<p class="empty">No threads match “${esc(S.q)}”.</p>`) : ""}</div>`;
  }
  function sideNeeds() {
    const list = THREADS.filter((t) => t.state === "needs");
    return `<div class="sb-h"><h2>Needs you</h2></div><div class="sb-body">${list.map(threadRow).join("")}</div>`;
  }

  // ---------- the conversation ----------
  const VERB = { read: "Read", edit: "Edit", write: "Write", run: "Ran", test: "Test", web: "Fetch", search: "Search", agent: "Agent", pr: "PR" };
  const isPath = (s) => /^[\w.-]+(\/[\w.-]+)+$|^[\w-]+\.\w+$/.test(s);
  function stepRow(st, id) {
    const [kind, what, res] = st;
    const changed = (CHANGES[id] || []).some((f) => f[0] === what);
    const p = (kind === "edit" || kind === "write") && changed ? `<a data-file="${esc(what)}">${esc(what)}</a>` : esc(what);
    const r = !res ? "" : /^[+−-]/.test(res) ? pm(...res.split(" ").map((x) => Number(x.replace(/[^\d]/g, "")) || 0)) : `<span class="${/passed|done|green/.test(res) ? "ok" : ""}">${esc(res)}</span>`;
    return `<li class="step"><span class="v">${VERB[kind] || kind}</span><span class="p${isPath(what) ? "" : ""}">${p}</span><span class="r">${r}</span></li>`;
  }
  const stepsSummary = (steps) => {
    const c = {};
    for (const [k] of steps) c[VERB[k] || k] = (c[VERB[k] || k] || 0) + 1;
    return Object.entries(c).map(([k, n]) => `${k} ${n}`).join(" · ");
  };
  function chart() {
    const d = [2.1, 2.2, 2.9, 3, 2.9, 1.7, 1.6], p = [3.4, 3.5, 4.6, 4.8, 4.7, 2.4, 2.2], days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const x = (i) => 30 + i * 88, y = (v) => 130 - v * 24;
    const line = (vs) => vs.map((v, i) => `${x(i)},${y(v)}`).join(" ");
    return `<svg viewBox="0 0 600 150" role="img" aria-label="Board load, p95">
      <line x1="30" x2="580" y1="${y(2.5)}" y2="${y(2.5)}" stroke="var(--ink-3)" stroke-dasharray="3 4"/><text x="584" y="${y(2.5) + 4}" font-size="10" fill="var(--ink-3)">goal</text>
      <polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${line(d)}"/><polyline fill="none" stroke="var(--green)" stroke-width="2" points="${line(p)}"/>
      ${days.map((dd, i) => `<text x="${x(i)}" y="146" font-size="10" text-anchor="middle" fill="var(--ink-3)">${dd}</text>`).join("")}
      <text x="${x(6) - 4}" y="${y(1.6) - 8}" font-size="10" text-anchor="end" fill="var(--ink-2)">Desktop 1.6s</text><text x="${x(6) - 4}" y="${y(2.2) - 8}" font-size="10" text-anchor="end" fill="var(--ink-2)">Phone 2.2s</text></svg>`;
  }
  const flow = () => `<div class="flow"><span>Agent<small>ab_page_write</small></span><span class="to">→</span><span>dashy server<small>checks the widget</small></span><span class="to">→</span>
    <div class="flow-2"><span class="on">Sandboxed frame<small>allow-scripts</small></span><span>Link card<small>sites that refuse</small></span></div></div>`;
  function block(b, i, t) {
    const at = when(b);
    const gut = (fold) => `<div class="gut">${fold ? `<button class="fold" type="button" data-steps="${t.id}:${i}" aria-label="Fold">${I("caret")}</button>` : ""}<span>${clock(at)}</span></div>`;
    switch (b[0]) {
      case "you": return `<div class="blk" data-blk="${i}">${gut()}<div class="body you-say"><b>You</b>${md(b[1])}</div></div>`;
      case "agent": return `<div class="blk" data-blk="${i}">${gut()}<div class="body say"><p>${md(b[1])}</p></div></div>`;
      case "steps": {
        const open = S.open[`${t.id}:${i}`];
        return `<div class="blk${open ? "" : " is-shut"}" data-blk="${i}">${gut(true)}<div class="body"><div class="steps-h" data-steps="${t.id}:${i}">${plural(b[1].length, "step")}<span class="k">${stepsSummary(b[1])}</span></div>
          <ul class="steps">${b[1].map((s) => stepRow(s, t.id)).join("")}</ul></div></div>`;
      }
      case "diff": {
        const add = b[3].filter((l) => l[0] === "+").length, del = b[3].filter((l) => l[0] === "-").length;
        return `<div class="blk" data-blk="${i}">${gut()}<div class="body code"><div class="code-h">${I("file", "i--s")}<a class="lnk" data-file="${esc(b[1])}">${esc(b[1])}</a>${pm(add, del)}
          <button class="ib" type="button" data-file="${esc(b[1])}" title="Open in a tab" aria-label="Open in a tab">${I("maximize", "i--s")}</button></div>
          <pre class="lines" style="--from:${b[2] - 1}">${b[3].map(([m, s]) => `<span class="ln${m === "+" ? " ln--add" : m === "-" ? " ln--del" : ""}"><i>${m === " " ? "" : m === "-" ? "−" : m}</i>${esc(s)}</span>`).join("")}</pre></div></div>`;
      }
      case "choice": return `<div class="blk" data-blk="${i}">${gut()}<div class="body say"><p>${md(b[1])}</p><div class="opts">${b[2].map((o) => `<button class="opt${o === b[3] ? " is-on" : ""}" type="button" disabled>${o === b[3] ? I("check", "i--s") : ""}${esc(o)}</button>`).join("")}</div></div></div>`;
      case "chart": return `<div class="blk" data-blk="${i}">${gut()}<div class="body fig"><b>${esc(b[1])}</b>${chart()}</div></div>`;
      case "flow": return `<div class="blk" data-blk="${i}">${gut()}<div class="body fig">${flow()}</div></div>`;
      case "changes": return `<div class="blk" data-blk="${i}">${gut()}<div class="body"><button class="chg" type="button" data-act="changes">${I("diff", "i--s")}${plural(t.files, "file")} ${pm(t.add, t.del)}</button></div></div>`;
      case "live": return `<div class="blk" data-blk="${i}">${gut()}<div class="body live"><i class="p"></i><span class="t">${esc(b[1])}</span><span class="d">step 8 · ${esc(b[3])}</span><button class="btn btn--line" type="button">${I("stop", "i--s")}Stop</button></div></div>`;
      case "ask": return `<div class="blk" data-blk="${i}">${gut()}<div class="body ask"><b>${esc(b[1])}</b><pre>${esc(b[2])}</pre><button class="btn" type="button" data-answer="${t.id}">Allow</button><button class="btn btn--line" type="button" data-answer="${t.id}">Deny</button></div></div>`;
    }
    return "";
  }
  function convo(t) {
    const c = convoOf(t.id);
    return `<div class="convo"><h1>${esc(t.title)}</h1><p class="sub">${bird(t.id, "bird")}${t.agent || "Claude"} ${t.id} · started ${clock(when(c[0]))}</p>${c.map((b, i) => block(b, i, t)).join("")}</div>`;
  }
  const replyBox = (t) => `<div class="reply"><form class="rbox" data-reply="${t.id}"><button class="ib" type="button" title="Attach" aria-label="Attach">${I("clip")}</button>
    <textarea rows="1" data-draft="${t.id}" placeholder="${t.state === "live" ? "Queue a message" : "Reply"}" aria-label="Reply">${esc(S.drafts[t.id] || "")}</textarea>
    <button class="btn" type="submit">${I(t.state === "live" ? "clock" : "arrowUp", "i--s")}${t.state === "live" ? "Queue" : "Send"}</button></form></div>`;

  // ---------- a file, a preview, an overview ----------
  function fileLines(path) {
    if (FILES[path]) return FILES[path];
    const f = Object.values(CHANGES).flat().find((x) => x[0] === path);
    if (f && f[1] === "D") return Array.from({ length: 12 }, (_, i) => ["-", i === 0 ? `# ${path.split("/").pop()}` : i === 1 ? "import pytest" : `def test_legacy_case_${i}():  # ${f[3]} lines in all`]);
    const name = path.split("/").pop().replace(/\.\w+$/, "");
    return [[" ", `import { card } from "../card.mjs";`], [" ", ""], [" ", `export const kind = "${name}";`], ["-", "export const span = 1;"], ["+", `export const span = (w) => (w.embed ? "full" : 1);`], [" ", ""], [" ", `export function render(w) {`], [" ", `  return card(w, draw${name[0].toUpperCase()}${name.slice(1)}(w));`], [" ", "}"]];
  }
  function fileView(tb) {
    const f = (CHANGES[tb.id] || []).find((x) => x[0] === tb.path) || [tb.path, "M", 0, 0];
    const lines = fileLines(tb.path);
    return `<div class="file"><div class="file-h"><span class="fs fs--${f[1]}">${f[1]}</span><span>${{ A: "New file", M: "Changed", D: "Deleted" }[f[1]]}</span>${pm(f[2], f[3])}</div>
      <pre class="lines">${lines.map(([m, s]) => `<span class="ln${m === "+" ? " ln--add" : m === "-" ? " ln--del" : ""}"><i>${m === " " ? "" : m === "-" ? "−" : m}</i>${esc(s)}</span>`).join("")}</pre></div>`;
  }
  const preview = () => `<div class="prev"><div class="prev-bar"><button class="ib" type="button" aria-label="Reload" title="Reload">${I("sync")}</button><span class="url">localhost:5173/board/reliability</span><button class="ib" type="button" aria-label="Open in the browser" title="Open in the browser">${I("external")}</button></div>
    <div class="prev-page"><div class="c">Uptime<b>99.94%</b></div><div class="c">p95<b>310 ms</b></div><div class="c">Errors<b>0.02%</b></div><div class="c wide">grafana.acme.dev, full width</div><div class="c">Deploys<b>14</b></div><div class="c">Open incidents<b>0</b></div><div class="c">On call<b>Ana</b></div></div></div>`;
  function overview(t) {
    const c = convoOf(t.id);
    const last = [...c].reverse().find((b) => b[0] === "agent");
    return `<div class="overview"><h1>${esc(t.title)}</h1><p>${md(last ? last[1] : "")}</p>
      ${c.some((b) => b[0] === "chart") ? `<div class="fig"><b>Board load, p95 (s)</b>${chart()}</div>` : ""}
      ${c.some((b) => b[0] === "flow") ? `<h3>How an embed reaches the board</h3><div class="fig">${flow()}</div>` : ""}
      ${c.some((b) => b[0] === "ask" || b[0] === "live") ? c.filter((b) => b[0] === "ask" || b[0] === "live").map((b) => block(b, c.indexOf(b), t)).join("") : ""}
      <h3>Changes</h3>${t.files ? `<ul class="ups">${changesOf(t.id, "session").slice(0, 8).map((f) => `<li><span class="fs fs--${f[1]}">${f[1]}</span><a class="lnk mono" data-file="${esc(f[0])}">${esc(f[0])}</a><span style="margin-left:auto">${pm(f[2], f[3])}</span></li>`).join("")}</ul>` : `<p class="empty" style="padding:0">No changes.</p>`}
      <h3>Thread</h3>${details(t)}</div>`;
  }

  // ---------- the editor ----------
  const tabName = (tb) => (tb.k === "f" ? tb.path.split("/").pop() : tb.k === "p" ? "localhost:5173" : T(tb.id).title);
  const tabIcon = (tb) => (tb.k === "f" ? I("file", "i--s") : tb.k === "p" ? I("globe", "i--s") : bird(tb.id));
  function renderEditor() {
    const tb = tab();
    const tabs = S.tabs.map((x, i) => {
      const t = T(x.id);
      const dot = x.k === "t" || x.k === "o" ? (t.state === "live" ? `<span class="dot"><i></i></span>` : t.state === "needs" ? `<span class="dot dot--needs"><i></i></span>` : "") : "";
      return `<div class="tab${i === S.on ? " is-on" : ""}${i === S.peek ? " is-peek" : ""}" role="tab" aria-selected="${i === S.on}" data-tab="${i}" title="${esc(x.k === "f" ? x.path : tabName(x))}">${tabIcon(x)}<span class="tn">${esc(tabName(x))}</span>${dot}<button class="x" type="button" data-close="${i}" aria-label="Close">${I("x", "i--s")}</button></div>`;
    }).join("");
    if (!tb) {
      $("editor").innerHTML = `<div class="tabs" role="tablist"></div><div class="doc"><div class="nothing"><div class="logo"></div><dl><dt>Go to a thread</dt><dd><kbd>⌘K</kbd></dd><dt>New thread</dt><dd><kbd>⌘N</kbd></dd><dt>Side bar</dt><dd><kbd>⌘B</kbd></dd><dt>Panel</dt><dd><kbd>⌘J</kbd></dd></dl><button class="btn m-only" type="button" data-act="side">Threads</button></div></div>`;
      return;
    }
    const t = T(tb.id);
    const crumbs = `<div class="crumbs" data-k="${tb.k}">${t.ws ? `<span>${I("folder")}${esc(ws(t.ws).name)}</span>` : ""}${t.branch ? `<span>${I("branch")}${esc(t.branch)}</span>` : ""}${tb.k === "f" ? tb.path.split("/").map((p) => `<span>${esc(p)}</span>`).join("") : ""}
      <span class="acts">${local(t) && tb.k !== "p" ? `<button class="ib" type="button" data-act="preview" title="Preview" aria-label="Preview">${I("globe")}</button>` : ""}
      ${tb.k === "t" || tb.k === "o" ? `<button class="ib" type="button" title="Archive" aria-label="Archive">${I("archive")}</button><button class="ib" type="button" title="Open page" aria-label="Open page">${I("maximize")}</button>` : ""}
      <button class="ib${S.aux ? " is-on" : ""}" type="button" data-act="aux" title="${S.chat === "side" ? "Chat" : "Details"}" aria-label="${S.chat === "side" ? "Chat" : "Details"}">${I("panel")}</button></span></div>`;
    const body = tb.k === "t" ? convo(t) : tb.k === "f" ? fileView(tb) : tb.k === "p" ? preview() : overview(t);
    $("editor").innerHTML = `<div class="tabs" role="tablist">${tabs}</div>${crumbs}<div class="doc" id="doc" data-key="${esc(key(tb))}">${body}</div>${tb.k === "t" ? replyBox(t) : ""}`;
    restoreScroll();
  }
  const key = (tb) => `${tb.k}:${tb.id}:${tb.path || ""}`;
  const scrolls = {};
  function restoreScroll() {
    const d = $("doc");
    if (!d) return;
    const k = d.dataset.key;
    // A conversation opens at its end; a file, a preview and a summary at their start.
    d.scrollTop = k in scrolls ? scrolls[k] : tab().k === "t" ? d.scrollHeight : 0;
    d.onscroll = () => (scrolls[k] = d.scrollTop);
  }

  // ---------- the panel ----------
  function renderPanel() {
    const t = cur();
    if (!t) return ($("panel").innerHTML = "");
    const checks = CHECKS[t.id] || [];
    const tabs = [...(local(t) ? [["terminal", "Terminal", ""]] : []), ["steps", "Steps", convoOf(t.id).filter((b) => b[0] === "steps").reduce((n, b) => n + b[1].length, 0)], ...(checks.length ? [["checks", "Checks", checks.filter((c) => c[0] !== "ok").length || ""]] : [])];
    const on = tabs.some(([k]) => k === S.ptab) ? S.ptab : tabs[0][0];
    let body = "";
    if (on === "terminal") body = `<pre class="term">${(TERMINAL[t.id] || [`${FOLDERS[t.ws] || "~"} ${t.branch || ""} $ `]).map((l) => esc(l).replace(/^(~\S*(?: \S+)? \$)/, '<span class="pr">$1</span>').replace(/(✔.*|\d[\d,]* passed.*)/, '<span class="ok">$1</span>')).join("\n")}<span class="cur"></span></pre>`;
    if (on === "steps") {
      const rows = [];
      convoOf(t.id).forEach((b) => { if (b[0] === "steps") b[1].forEach((s, j) => rows.push([when(b) - j * 0.3, s])); });
      body = `<ul class="log">${rows.map(([m, s]) => `<li><time>${clock(Math.round(m))}</time><span class="v">${VERB[s[0]] || s[0]}</span><span>${esc(s[1])}</span><span class="r">${s[2] ? esc(s[2]) : ""}</span></li>`).join("")}</ul>`;
    }
    if (on === "checks") body = `<ul class="checks">${checks.map(([s, n, d]) => `<li><span class="ck ck--${s}">${s === "ok" ? I("check") : ""}</span><span>${esc(n)}</span><span>${esc(d)}</span></li>`).join("")}</ul>`;
    $("panel").innerHTML = `<div class="ptabs" role="tablist">${tabs.map(([k, l, c]) => `<button class="ptab${k === on ? " is-on" : ""}" type="button" role="tab" data-ptab="${k}">${l}${c ? `<span class="c">${c}</span>` : ""}</button>`).join("")}
      <span class="acts"><button class="ib" type="button" data-act="big" title="${(phone() ? M.big : S.big) ? "Restore" : "Maximize"}" aria-label="${(phone() ? M.big : S.big) ? "Restore" : "Maximize"}">${I((phone() ? M.big : S.big) ? "restore" : "maximize")}</button><button class="ib" type="button" data-act="panel" title="Close" aria-label="Close">${I("x")}</button></span></div>
      <div class="pbody">${body}</div>`;
    const pb = $("panel").querySelector(".pbody");
    if (on === "terminal") pb.scrollTop = pb.scrollHeight;
  }

  // ---------- the details beside the editor, or the chat ----------
  function details(t) {
    const c = convoOf(t.id);
    const turns = c.filter((b) => b[0] === "you").length;
    return `<dl class="kv"><dt>Agent</dt><dd>${bird(t.id)}${t.agent || "Claude"} ${t.id}</dd>${t.ws ? `<dt>Folder</dt><dd class="mono">${FOLDERS[t.ws]}</dd>` : ""}
      <div class="m-only m-rows"><dt>Machine</dt><dd>${t.agent === "Codex" ? "Cloud" : "orchard"}</dd><dt>Model</dt><dd>${t.agent === "Codex" ? "GPT-5.5" : "Opus 5.5"}</dd><dt>Context</dt><dd>${t.id === "finch" ? 71 : t.id === "avocet" ? 42 : 18}%</dd></div>
      <dt>Started</dt><dd>${clock(when(c[0]))}, from agentbook</dd><dt>Turns</dt><dd>${turns}</dd><dt>Worked</dt><dd>${Math.max(2, Math.round((when(c[0]) - when(c.at(-1))) * 0.8))}m</dd></dl>`;
  }
  function sec(id, name, n, body) {
    return `<section class="sec${S.shut[id] ? " is-shut" : ""}"><button class="sec-h" type="button" data-shut="${id}">${I("caret")}${name}${n ? `<span class="n">${n}</span>` : ""}</button><div class="sec-b">${body}</div></section>`;
  }
  function renderAux() {
    const t = cur();
    if (!t) return ($("aux").innerHTML = "");
    if (S.chat === "side") {
      $("aux").innerHTML = `<div class="sb-h chat-h">${bird(t.id)}<b>${t.agent || "Claude"} ${t.id}</b>
        <button class="ib" type="button" data-act="aux" title="Close" aria-label="Close">${I("x")}</button></div><div class="sb-body" id="auxdoc">${convo(t)}</div>${replyBox(t)}`;
      const d = $("auxdoc");
      d.scrollTop = d.scrollHeight;
      return;
    }
    const checks = CHECKS[t.id] || [];
    const pics = t.id === "avocet" || t.id === "finch";
    $("aux").innerHTML = `<div class="sb-h"><h2>Details</h2><span class="m-only m-acts">${local(t) ? `<button class="ib" type="button" data-act="preview" title="Preview" aria-label="Preview">${I("globe")}</button>` : ""}<button class="ib" type="button" title="Archive" aria-label="Archive">${I("archive")}</button><button class="ib" type="button" title="Open page" aria-label="Open page">${I("maximize")}</button></span><button class="ib" type="button" data-act="aux" title="Close" aria-label="Close">${I("x")}</button></div>
      <div class="sb-body">
        ${sec("thread", "Thread", "", details(t))}
        ${t.pr ? sec("pr", "Pull request", "", `<div class="prc"><b>${I(t.pr.state === "merged" ? "merge" : "pr", "i--s")}#${t.pr.n} ${t.id === "finch" ? "Remove dead code and the tests for them" : "Batch the cart's tax lookups"}</b><small>Acme-AI/platform · ${t.pr.state === "merged" ? "Merged" : "Open"}${checks.length ? ` · ${checks.filter((x) => x[0] === "ok").length} of ${checks.length} checks passed` : ""}</small>${pm(t.add, t.del)}</div>`) : ""}
        ${t.id === "finch" ? sec("loops", "Loops", 2, `<ul class="loops"><li>${I("repeat", "i--s")}<span>Check CI on #16613 and fix what broke</span><span>in 20m</span></li><li>${I("repeat", "i--s")}<span>Daily open-PR check for Acme-AI/platform</span><span>in 6m</span></li></ul>`) : ""}
        ${pics ? sec("assets", "Assets", t.id === "avocet" ? 4 : 2, `<div class="pics"><div class="pic" style="--h1:#2e9e6e" data-t="${clock(29)}"></div><div class="pic" style="--h1:#6d4fd8" data-t="${clock(28)}"></div>${t.id === "avocet" ? `<div class="thumb" data-t="Board load"><svg viewBox="0 0 100 60"><polyline fill="none" stroke="var(--accent)" stroke-width="2.5" points="6,30 20,28 34,18 48,16 62,18 76,36 92,38"/><polyline fill="none" stroke="var(--green)" stroke-width="2.5" points="6,14 20,12 34,6 48,4 62,6 76,28 92,32"/></svg></div><div class="thumb" data-t="Embed states"><svg viewBox="0 0 100 60" fill="none" stroke="var(--ink-2)" stroke-width="1.6"><rect x="6" y="8" width="24" height="12" rx="2"/><rect x="38" y="8" width="24" height="12" rx="2"/><rect x="70" y="4" width="24" height="10" rx="2" stroke="var(--green)"/><rect x="70" y="20" width="24" height="10" rx="2" stroke="var(--red)"/><path d="M30 14h8M62 14l8-5M62 14l8 11"/></svg></div>` : ""}</div>`) : ""}
      </div>`;
  }

  // ---------- title, activity bar, status ----------
  function renderTitle() {
    const t = cur();
    const on = (k) => (phone() ? (k === "panel" ? M.sheet : M.drawer === k) : S[k]);
    $("title").innerHTML = `<button class="m-only m-menu" type="button" data-act="side" title="Threads" aria-label="Threads">${I("menu")}</button><div class="logo" role="img" aria-label="agentbook"></div><button class="mode" type="button" title="Mode">${I("split", "i--s")}Workbench${I("caret")}</button>
      <button class="cmd" type="button" data-act="pal">${I("search", "i--s")}<span>Search</span><kbd>⌘K</kbd></button>
      <div class="tb-btns"><button class="tb-btn d-only${S.side ? " is-on" : ""}" type="button" data-act="side" title="Side bar ⌘B" aria-label="Side bar">${I("sidebar")}</button>
      <button class="tb-btn${on("panel") ? " is-on" : ""}" type="button" data-act="panel" title="Panel ⌘J" aria-label="Panel">${I("bottom")}</button>
      <button class="tb-btn${on("aux") ? " is-on" : ""}" type="button" data-act="aux" title="${S.chat === "side" ? "Chat" : "Details"} ⌥⌘B" aria-label="${S.chat === "side" ? "Chat" : "Details"}">${I("panel")}</button></div><span class="you" title="You">D</span>`;
  }
  function renderAct() {
    const t = cur();
    const needs = THREADS.filter((x) => x.state === "needs").length;
    const b = (v, icon, name, badge = "", sun = false) => `<button type="button" class="${S.view === v && (S.side || phone()) ? "is-on" : ""}" data-view="${v}" title="${name}" aria-label="${name}">${I(icon, "i--l")}${badge ? `<span class="badge${sun ? " badge--sun" : ""}">${badge}</span>` : ""}</button>`;
    $("act").innerHTML = b("threads", "comment", "Threads") + b("changes", "diff", "Changes", t?.files || "") + b("search", "search", "Search") + b("needs", "bell", "Needs you", needs, true) + `<span class="grow"></span><button type="button" title="Settings" aria-label="Settings">${I("gear", "i--l")}</button>`;
  }
  function renderStatus() {
    const t = cur();
    const st = $("status");
    st.classList.toggle("is-needs", t?.state === "needs");
    if (!t) return (st.innerHTML = "");
    const checks = CHECKS[t.id] || [];
    const ok = checks.filter((c) => c[0] === "ok").length, run = checks.length - ok;
    const state = { live: `<i class="lp lp--live"></i>Working 2m 46s`, needs: `${I("bell")}Needs you`, idle: `<i class="lp" style="opacity:.5"></i>Idle`, done: `${I("check")}Done` }[t.state];
    st.innerHTML = `${t.branch ? `<button class="bn" type="button" title="Branch">${I("branch")}<span>${esc(t.branch)}</span></button>` : ""}
      ${t.agent === "Codex" ? `<button class="d-only" type="button">${I("cloud")}Cloud</button>` : `<button class="d-only" type="button" title="Machine">${I("laptop")}orchard</button>`}
      ${checks.length ? `<button type="button" data-ptab="checks" title="Checks">${I("check")}${ok}${run ? ` ${I("clock")}${run}` : ""}</button>` : ""}
      <span class="grow"></span>
      ${t.files ? `<button type="button" data-act="changes" title="Changes">${plural(t.files, "file")} ${pm(t.add, t.del)}</button>` : ""}
      <button class="d-only" type="button" title="Context">Context ${t.id === "finch" ? 71 : t.id === "avocet" ? 42 : 18}%</button>
      <button class="d-only" type="button" title="Model">${t.agent === "Codex" ? "GPT-5.5" : "Opus 5.5"}</button>
      <button type="button" title="State">${state}</button>`;
  }

  function render() {
    applyTheme();
    const ide = $("ide");
    const ph = phone();
    // A phone has the chat in the editor: the right of a phone is a drawer.
    if (ph && S.chat === "side") {
      S.chat = "editor";
      S.tabs = S.tabs.map((x) => (x.k === "o" ? { ...x, k: "t" } : x));
    }
    ide.classList.toggle("is-phone", ph);
    ide.classList.toggle("drawer-side", ph && M.drawer === "side");
    ide.classList.toggle("drawer-aux", ph && M.drawer === "aux" && !!cur());
    ide.classList.toggle("sheet", ph && M.sheet && !!cur());
    ide.classList.toggle("sheet-big", ph && M.big);
    ide.classList.toggle("no-side", !ph && !S.side);
    ide.classList.toggle("no-aux", !ph && (!S.aux || !cur()));
    ide.classList.toggle("no-panel", (!ph && !S.panel) || !cur() || tab()?.k === "p");
    ide.classList.toggle("chat-side", S.chat === "side");
    ide.style.setProperty("--panel-h", S.big ? "62vh" : `${S.panelH || 220}px`);
    if (S.sideW) ide.style.setProperty("--side-w", `${S.sideW}px`);
    if (S.auxW) ide.style.setProperty("--aux-w", `${S.auxW}px`);
    renderTitle();
    renderAct();
    $("side").innerHTML = { threads: sideThreads, changes: sideChanges, search: sideSearch, needs: sideNeeds }[S.view]() + `<div class="m-only m-foot"><button class="mode" type="button" title="Mode">${I("split", "i--s")}Workbench${I("caret")}</button></div>`;
    renderEditor();
    renderPanel();
    renderAux();
    renderStatus();
    document.querySelector('[data-flip="theme"]').textContent = `Theme: ${(THEMES.find((x) => x.id === S.theme) || {}).name}`;
    document.querySelector('[data-flip="dark"]').textContent = S.dark ? "Dark" : "Light";
    document.querySelector('[data-flip="chat"]').textContent = S.chat === "side" ? "Chat on the right" : "Chat in the editor";
    save();
  }

  // ---------- opening and closing tabs ----------
  // A click opens a thread in the peek tab (in italics), which the next click replaces; a double click, or writing in
  // it, keeps it.
  function openTab(tb, keep = false) {
    const i = S.tabs.findIndex((x) => key(x) === key(tb));
    if (i >= 0) {
      S.on = i;
      if (keep && S.peek === i) S.peek = -1;
    } else if (S.peek >= 0 && !keep) {
      S.tabs[S.peek] = tb;
      S.on = S.peek;
    } else {
      S.tabs.splice(S.on + 1, 0, tb);
      if (S.peek > S.on) S.peek++;
      S.on = S.on + 1;
      if (!keep) S.peek = S.on;
      if (S.tabs.length === 1) S.on = 0, S.peek = keep ? -1 : 0;
    }
    render();
  }
  const openThread = (id, keep) => openTab({ k: S.chat === "side" ? "o" : "t", id }, keep);
  const openFile = (path, keep) => openTab({ k: "f", id: cur().id, path }, keep);
  function closeTab(i) {
    S.tabs.splice(i, 1);
    if (S.peek === i) S.peek = -1;
    else if (S.peek > i) S.peek--;
    if (S.on >= i) S.on = Math.max(0, S.on - 1);
    if (!S.tabs.length) S.on = 0;
    render();
  }

  // ---------- the palette ----------
  let pal = { q: "", at: 0, items: [] };
  const CMDS = [
    ["New thread", "⌘N", () => alert("New thread")],
    ["Side bar", "⌘B", () => { S.side = !S.side; render(); }],
    ["Panel", "⌘J", () => { S.panel = !S.panel; render(); }],
    ["Details", "⌥⌘B", () => { S.aux = !S.aux; render(); }],
    ["Changes", "", () => { S.view = "changes"; S.side = true; render(); }],
    ["Terminal", "", () => { S.panel = true; S.ptab = "terminal"; render(); }],
    ["Close tab", "⌘W", () => closeTab(S.on)],
  ];
  function palItems() {
    const q = pal.q.trim();
    if (q.startsWith(">")) return CMDS.filter(([n]) => n.toLowerCase().includes(q.slice(1).trim().toLowerCase())).map(([n, k, run]) => ({ html: `${I("next", "i--s")}<span>${n}</span>${k ? `<small><kbd>${k}</kbd></small>` : ""}`, run }));
    return THREADS.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())).map((t) => ({ html: `<i class="st st--${t.state}"></i><span>${esc(t.title)}</span><small>${esc(ws(t.ws).name)}</small>`, run: () => openThread(t.id, true) }));
  }
  function renderPal() {
    pal.items = palItems();
    pal.at = Math.min(pal.at, Math.max(0, pal.items.length - 1));
    $("pal-list").innerHTML = pal.items.map((x, i) => `<li role="option" class="${i === pal.at ? "is-on" : ""}" data-pal="${i}">${x.html}</li>`).join("");
  }
  function showPal(q = "") {
    $("pal").hidden = false;
    pal = { q, at: 0, items: [] };
    $("pal-q").value = q;
    renderPal();
    $("pal-q").focus();
  }
  const hidePal = () => ($("pal").hidden = true);
  $("pal-q").addEventListener("input", (e) => { pal.q = e.target.value; pal.at = 0; renderPal(); });
  $("pal-q").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); pal.at = Math.max(0, Math.min(pal.items.length - 1, pal.at + (e.key === "ArrowDown" ? 1 : -1))); renderPal(); }
    if (e.key === "Enter") { const it = pal.items[pal.at]; hidePal(); it?.run(); }
    if (e.key === "Escape") hidePal();
  });
  $("pal").addEventListener("click", (e) => {
    const li = e.target.closest("[data-pal]");
    if (li) { hidePal(); pal.items[Number(li.dataset.pal)].run(); }
    else if (!e.target.closest(".pal-box")) hidePal();
  });

  // ---------- clicks ----------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("button, [data-tab], a[data-file], [data-steps], [data-act]");
    if (!el || el.closest("#pal")) return;
    const d = el.dataset;
    if (d.flip === "theme") { const i = THEMES.findIndex((x) => x.id === S.theme); S.theme = THEMES[(i + 1) % THEMES.length].id; return render(); }
    if (d.flip === "dark") { S.dark = !S.dark; return render(); }
    if (d.flip === "chat") {
      S.chat = S.chat === "side" ? "editor" : "side";
      S.tabs = S.tabs.map((x) => (x.k === "t" || x.k === "o" ? { ...x, k: S.chat === "side" ? "o" : "t" } : x));
      S.aux = true;
      return render();
    }
    if (d.close) { e.stopPropagation(); return closeTab(Number(d.close)); }
    if (d.tab) { S.on = Number(d.tab); return render(); }
    if (d.open) { M.drawer = null; return openThread(d.open, false); }
    if (d.file) { M.drawer = null; return openFile(d.file, false); }
    if (d.fold) { S.folded = S.folded.includes(d.fold) ? S.folded.filter((x) => x !== d.fold) : [...S.folded, d.fold]; return render(); }
    if (d.shut) { S.shut[d.shut] = !S.shut[d.shut]; return render(); }
    if (d.steps) { S.open[d.steps] = !S.open[d.steps]; const k = key(tab()); const sc = $("doc")?.scrollTop; render(); if (sc != null) { $("doc").scrollTop = sc; scrolls[k] = sc; } return; }
    if (d.scope) { S.scope = d.scope; return render(); }
    if (d.view && phone()) { S.view = d.view; M.drawer = "side"; render(); if (S.view === "search") $("sq")?.focus(); return; }
    if (d.view) { if (S.view === d.view && S.side) S.side = false; else { S.view = d.view; S.side = true; } render(); if (S.view === "search") $("sq")?.focus(); return; }
    if (d.ptab) { S.ptab = d.ptab; S.panel = true; if (phone()) M.sheet = true; return render(); }
    if (d.jump) {
      if (tab()?.k !== "t") return;
      const b = document.querySelector(`#doc [data-blk="${d.jump}"]`);
      if (b) { b.scrollIntoView({ block: "center", behavior: "smooth" }); b.classList.remove("is-flash"); void b.offsetWidth; b.classList.add("is-flash"); }
      return;
    }
    if (d.answer) { const t = T(d.answer); t.state = "live"; CONVOS[t.id] = [...CONVOS[t.id].filter((b) => b[0] !== "ask"), ["you", el.textContent.trim(), 0], ["live", "terraform apply", 0, "4s"]]; return render(); }
    const act = d.act;
    if (act === "side") { if (phone()) M.drawer = M.drawer === "side" ? null : "side"; else S.side = !S.side; return render(); }
    if (act === "panel") { if (phone()) { M.sheet = !M.sheet; M.big = M.big && M.sheet; M.drawer = null; } else S.panel = !S.panel; return render(); }
    if (act === "aux") { if (phone()) M.drawer = M.drawer === "aux" ? null : "aux"; else S.aux = !S.aux; return render(); }
    if (act === "big") { if (phone()) M.big = !M.big; else S.big = !S.big; return render(); }
    if (act === "shut") { M.drawer = null; M.sheet = M.big = false; return render(); }
    if (act === "pal") return showPal();
    if (act === "changes" && phone()) { S.view = "changes"; M.drawer = "side"; return render(); }
    if (act === "changes") { S.view = "changes"; S.side = true; const f = changesOf(cur().id, S.scope)[0]; return f ? openFile(f[0], false) : render(); }
    if (act === "preview") M.drawer = null;
    if (act === "preview") return openTab({ k: "p", id: cur().id }, true);
    if (act === "fold-all") { S.folded = WORKSPACES.map((w) => w.id); return render(); }
    if (act === "fold-dirs") { for (const f of changesOf(cur().id, S.scope)) S.shut[`dir:${cur().id}:${f[0].slice(0, f[0].lastIndexOf("/"))}`] = true; return render(); }
    if (act === "new") return alert("New thread");
  });
  document.addEventListener("dblclick", (e) => {
    const el = e.target.closest("[data-open], [data-file], [data-tab]");
    if (!el) return;
    if (el.dataset.open) openThread(el.dataset.open, true);
    else if (el.dataset.file) openFile(el.dataset.file, true);
    else if (Number(el.dataset.tab) === S.peek) { S.peek = -1; render(); }
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "sq") { S.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $("sq"); q.focus(); q.setSelectionRange(pos, pos); }
    if (e.target.dataset.draft) {
      S.drafts[e.target.dataset.draft] = e.target.value;
      e.target.style.height = "auto";
      e.target.style.height = `${e.target.scrollHeight}px`;
      if (S.on === S.peek) { S.peek = -1; document.querySelector(".tab.is-peek")?.classList.remove("is-peek"); }
    }
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = e.target.dataset.reply;
    const text = (S.drafts[id] || "").trim();
    if (!text) return;
    const t = T(id);
    CONVOS[id] = [...convoOf(id).filter((b) => b[0] !== "live"), ["you", text, 0], ["live", "Thinking", 0, "1s"]];
    t.state = "live";
    S.drafts[id] = "";
    delete scrolls[key(tab())];
    render();
  });

  // ---------- keys ----------
  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const typing = e.target.closest?.("input, textarea");
    if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); return showPal(); }
    if (mod && e.key.toLowerCase() === "p") { e.preventDefault(); return showPal(e.shiftKey ? ">" : ""); }
    if (mod && e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); S.aux = !S.aux; return render(); }
    if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); S.side = !S.side; return render(); }
    if (mod && e.key.toLowerCase() === "j") { e.preventDefault(); S.panel = !S.panel; return render(); }
    if (mod && e.key.toLowerCase() === "w") { e.preventDefault(); return closeTab(S.on); }
    if (e.key === "Escape" && !$("pal").hidden) return hidePal();
    if (e.key === "Escape" && (M.drawer || M.sheet)) { M.drawer = null; M.sheet = M.big = false; return render(); }
    if (typing || mod || e.altKey || !$("pal").hidden) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && S.view === "threads") {
      e.preventDefault();
      const rows = shownRows();
      const i = rows.indexOf(cur()?.id);
      const next = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next) openThread(next, false);
      document.querySelector(".side .row.is-on")?.scrollIntoView({ block: "nearest" });
    }
  });

  // ---------- grips ----------
  document.addEventListener("pointerdown", (e) => {
    const g = e.target.closest("[data-grip]");
    if (!g) return;
    e.preventDefault();
    const which = g.dataset.grip;
    const x0 = e.clientX, y0 = e.clientY;
    const w0 = which === "side" ? $("side").offsetWidth : which === "aux" ? $("aux").offsetWidth : $("panel").offsetHeight;
    g.classList.add("is-drag");
    document.body.classList.add("is-drag");
    const move = (ev) => {
      if (which === "side") S.sideW = Math.max(200, Math.min(480, w0 + ev.clientX - x0));
      if (which === "aux") S.auxW = Math.max(240, Math.min(640, w0 - (ev.clientX - x0)));
      if (which === "panel") { S.panelH = Math.max(100, Math.min(window.innerHeight * 0.7, w0 - (ev.clientY - y0))); S.big = false; }
      const ide = $("ide");
      ide.style.setProperty("--side-w", `${S.sideW || 272}px`);
      ide.style.setProperty("--aux-w", `${S.auxW || (S.chat === "side" ? 440 : 300)}px`);
      ide.style.setProperty("--panel-h", `${S.panelH || 220}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      g.classList.remove("is-drag");
      document.body.classList.remove("is-drag");
      save();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });

  PHONE.addEventListener("change", render);
  render();
  // A theme's font can arrive after the first render and push the conversation's end down.
  document.fonts.ready.then(() => { const d = $("doc"); if (d && tab()?.k === "t") d.scrollTop = d.scrollHeight; });
}
