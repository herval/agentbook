// The places agents are working on, put into the demo's real sidebar (not a drawing). Run in the page by shoot.mjs:
//   node shoot.mjs <demo>/#/ a.png 1440 "@places.js" a      (A: one "Working on" section above Agents)
//   ... a-folded                                            (A, the section folded)
//   ... b                                                    (B: each under its own row: Groups, Pages, Dashboards, Notes)
// The layout is the word after the script (window.MOCK). The demo has no dashboard and no note with a thread on it, so
// the mock adds one of each: a dashboard "Checkout latency" with egret's "Why is the orders page slow?", and the note
// "What platform keeps" read by finch's "Cut dead tests from core-api". Everything else is the demo's own rows.
(async () => {
  const mode = window.MOCK || "a";
  const side = await (await fetch("/api/q/side")).json();
  const R = side.records;
  const T = (id) => R[`thread:${id}`];
  const svg = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  // A place's colour, as its chips on the feed have it.
  const styleOf = (sel) => document.querySelector(sel)?.getAttribute("style") || "";
  const claudeHue = styleOf('.ag-threads a[href^="#/threads/"]');
  const live = (s) => s.effective === "working";
  const needs = (s) => s.effective === "needs";

  // Each place, and the threads on it that are running or wait on you.
  const threads = Object.values(R).filter((v) => v && v.id && R[`thread:${v.id}`] === v && !v.archived && !v.hidden && (live(v) || needs(v)));
  const on = (pred) => threads.filter(pred);
  const places = [];
  for (const k of side.order.page) {
    const p = R[k];
    places.push({ kind: "page", id: p.id, name: p.title, emoji: p.emoji || "📄", style: styleOf(`a.chip--page[title^="On the page ${p.title}"]`), href: `#/pages/${p.id}`, threads: on((s) => s.page === p.id) });
  }
  for (const k of side.order.group) {
    const g = R[k];
    places.push({ kind: "group", id: g.id, name: g.name, emoji: g.emoji || "👥", style: styleOf(`a.chip--group[title="In the group ${g.name}"]`), href: `#/groups/${g.id}`, threads: on((s) => s.group === g.id) });
  }
  places.push({ kind: "dashboard", id: "checkout-latency", name: "Checkout latency", emoji: "📊", style: "--hue:#2f6fd6;--tint:#e6eefb", href: "#/pages/checkout-latency", threads: [T("egret-0000-4000-8000-demo-egret") || Object.values(R).find((v) => v?.title === "Why is the orders page slow?")].filter(Boolean) });
  const note = R["note:what-platform-keeps"];
  places.push({ kind: "note", id: note.id, name: note.title, emoji: note.emoji || "📄", style: "--hue:#4a5462;--tint:#eef0f3", href: `#/notes/${note.id}`, threads: [Object.values(R).find((v) => v?.title === "Cut dead tests from core-api")].filter(Boolean) });
  const shown = places.filter((p) => p.threads.length);
  // Running ones first, then the ones that only wait on you; then by when they last moved.
  const at = (p) => p.threads.map((s) => s.updated || s.started || "").sort().pop();
  shown.sort((x, y) => (y.threads.some(live) ? 1 : 0) - (x.threads.some(live) ? 1 : 0) || at(y).localeCompare(at(x)));

  // What a place's row ends with: how many of its threads run (green, as an agent's), else how many wait on you (sun).
  const tally = (p) => {
    const n = p.threads.filter(live).length;
    const w = p.threads.filter(needs).length;
    const agents = [...new Set(p.threads.map((s) => s.agent))].length;
    const who = `${agents === 1 ? "1 agent" : `${agents} agents`} on it`;
    if (n) return `<span class="side-n" title="${n} running, ${w} waiting on you · ${who}">${n}</span>`;
    return `<span class="side-n side-n--sun" title="${w} waiting on you · ${who}">${w}</span>`;
  };
  const ico = (p) => `<span class="${p.kind === "group" ? "gr-ico" : p.kind === "note" ? "gr-ico nt-ico" : "pg-ico"}" style="${p.style}">${p.emoji}</span>`;
  const dot = (s) => (needs(s) ? "needs" : "live");
  const word = (s) => (needs(s) ? "needs you" : "live");
  const threadRows = (p) =>
    `<li class="ag-threads"><ul class="wip-nav">${p.threads
      .sort((a, b) => (needs(a) ? 0 : 1) - (needs(b) ? 0 : 1))
      .map((s) => `<li><a href="#/threads/${s.id}" title="${esc(s.title)}" style="${claudeHue}"><span class="wip-dot"><i class="dot dot--${dot(s)}"></i></span><span class="t">${esc(s.title)}</span><span class="m">${word(s)}</span></a></li>`)
      .join("")}</ul></li>`;
  const placeRow = (p, open, kindWord) =>
    `<li class="has-fold"><a href="${p.href}" title="${esc(p.name)}, a ${p.kind}">${ico(p)}<span class="ag-name"><b>${esc(p.name)}</b>${kindWord ? `<small>${p.kind}</small>` : ""}</span>${tally(p)}</a><button class="row-fold" type="button" aria-expanded="${open}">${svg("down")}</button></li>${open ? threadRows(p) : ""}`;

  const css = document.createElement("style");
  css.textContent = `
    .nav--places .pg-ico, .nav--places .gr-ico { width: 24px; height: 24px; font-size: 13px; }
    .nav--places .gr-ico { border-radius: 7px; }
    .nav--places .nt-ico { border-radius: 5px; }
    .side-n--sun::before { background: var(--sun); box-shadow: 0 0 0 1.5px var(--sun-edge); }
    .nav--places .ag-threads { padding-left: 26px; }
  `;
  document.head.append(css);
  const top = document.querySelector(".nav--top");
  const agentsLi = top.querySelector('[data-nav="agents"]');

  if (mode.startsWith("a")) {
    const folded = mode === "a-folded";
    const running = shown.filter((p) => p.threads.some(live)).length;
    const head = `<li class="has-fold" data-nav="working"><button class="nav-head" type="button" aria-expanded="${!folded}" title="Groups, pages, dashboards and notes your agents are working on"><span class="ico">${svg("spark")}</span>Working on${folded ? `<span class="side-n" title="${running} places with threads running">${running}</span>` : ""}</button><button class="row-fold" type="button" aria-expanded="${!folded}">${svg("down")}</button></li>`;
    const list = folded ? "" : `<li class="nav-sub"><ul class="nav nav--agents nav--places" aria-label="What your agents are working on">${shown.map((p, i) => placeRow(p, i === 0, false)).join("")}</ul></li>`;
    agentsLi.insertAdjacentHTML("beforebegin", head + list);
    // The Working on head as a row with no page of its own: its name folds it, like Agents' would without a profile.
    const h = top.querySelector('[data-nav="working"] .nav-head');
    h.style.cssText = "gap:10px;padding:6px 10px";
    h.querySelector(".ico").style.cssText = "width:22px;height:22px;display:inline-grid;place-items:center;color:var(--ink-2)";
    if (folded) h.querySelector(".side-n").style.marginLeft = "auto";
  } else {
    // B: each place under its own row, which folds them like Agents does its agents.
    for (const kind of ["group", "page", "dashboard", "note"]) {
      const key = { group: "groups", page: "pages", dashboard: "dashboards", note: "notes" }[kind];
      const li = top.querySelector(`[data-nav="${key}"]`);
      const mine = shown.filter((p) => p.kind === kind);
      if (!mine.length) continue;
      li.classList.add("has-fold");
      li.insertAdjacentHTML("beforeend", `<button class="row-fold" type="button" aria-expanded="true">${svg("down")}</button>`);
      li.insertAdjacentHTML("afterend", `<li class="nav-sub"><ul class="nav nav--agents nav--places" aria-label="${key} being worked on">${mine.map((p) => placeRow(p, false, false)).join("")}</ul></li>`);
    }
  }
  return shown.map((p) => `${p.kind} ${p.name}: ${p.threads.map((s) => `${s.title} (${s.effective})`).join(", ")}`);
})();
