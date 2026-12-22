{
  // Sample threads, projects and a page. The panel's three parts: which thread (the top), what was said or the drawing
  // (the middle), and the app's own box (the foot).
  const SITE = "admin.tinyshop.dev";
  const THREADS = [
    { id: "heron", agent: "claude", name: "Claude heron", where: "tinyshop", title: "Build the menubar popover", at: "now", state: "needs" },
    { id: "osprey", agent: "claude", name: "Claude osprey", where: "platform", title: "Move the SIEM log sinks to Datadog", at: "2m", state: "needs" },
    { id: "finch", agent: "claude", name: "Claude finch", where: "platform", title: "Cut dead tests from core-api", at: "now", state: "working" },
    { id: "parser", agent: "codex", name: "Codex wigeon", where: "platform", title: "Bump the parser", at: "1m", state: "working" },
    { id: "egret", agent: "claude", name: "Claude egret", where: "platform", title: "Why is the orders page slow?", at: "18m" },
    { id: "login", agent: "codex", name: "Codex plover", where: "platform", title: "Fix the login bug", at: "1h" },
    { id: "wren", agent: "claude", name: "Claude wren", where: "warehouse", title: "Deleted 9 unused BigQuery datasets", at: "3h" },
    { id: "quail", agent: "claude", name: "Claude quail", where: "dashy", title: "Add an embed widget to dashy", at: "Dec 20" },
  ];
  const SAID = [
    { you: "Why is the orders page slow?" },
    { step: `Read ${SITE}/orders` },
    { say: ["The page loads customers one at a time: <b>214 queries</b> for 50 orders.", "Loading them together takes the page from 4.1 s to 0.6 s. The change is on <code>orders-n-plus-one</code>, tests green."] },
  ];
  const MENUS = {
    agent: { label: "Agent", rows: [{ div: "orchard" }, { v: "claude", t: "Claude", f: "claude" }, { v: "codex", t: "Codex", f: "codex" }, { div: "laptop" }, { v: "lclaude", t: "Claude", f: "claude", n: "offline" }] },
    model: { label: "Model", rows: [{ v: "Opus", t: "Opus" }, { v: "Sonnet", t: "Sonnet" }, { v: "Haiku", t: "Haiku" }] },
    mode: { label: "Mode", rows: [{ v: "Ask", t: "Ask" }, { v: "Auto", t: "Auto" }, { v: "Plan", t: "Plan" }, { v: "Full access", t: "Full access" }] },
    ws: { label: "Workspace", rows: [{ v: "No workspace", t: "No workspace", i: "folder" }, { div: "" }, { v: "platform", t: "platform", i: "repo" }, { v: "tinyshop", t: "tinyshop", i: "repo" }, { v: "dashy", t: "dashy", i: "folder" }, { v: "warehouse", t: "warehouse", i: "repo" }, { div: "" }, { v: "+", t: "Add a workspace…", i: "plus" }] },
    branch: { label: "Branch", rows: [{ v: "main", t: "Current folder (main)", i: "branch" }, { v: "new", t: "New worktree", i: "worktree" }] },
    page: { label: "Where it goes", rows: [{ v: "Feed", t: "Your feed", i: "home" }] },
    browser: { label: "Browser", rows: [{ v: "Auto", t: "Auto", i: "screen" }, { v: "Manual", t: "Manual", i: "hand" }, { v: "Unattended", t: "Unattended", i: "clock" }] },
  };
  const q = new URLSearchParams(location.search);
  const st = { open: null, thread: null, q: "", pick: { agent: "claude", model: "Opus", mode: "Auto", ws: "platform", branch: "main", page: "Feed", browser: "Auto" } };
  const see = (v) => Object.assign(st, { q: "", thread: v === "thread" ? "egret" : null, open: v === "threads" ? "threads" : v === "project" ? "ws" : null, view: v });
  see(q.get("view") || "new");
  if (q.has("shot")) document.body.classList.add("is-shot");

  const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const av = (a, cls = "av--xs", on = "") => `<span class="av ${cls} av--pic"><img alt="" src="${FACES[a]}">${on ? `<i class="on${on === "needs" ? " on--needs" : ""}"></i>` : ""}</span>`;
  const meter = `<svg class="meter" viewBox="0 0 15 11">${[2.6, 4.7, 6.8, 8.9, 11].map((h, i) => `<rect x="${(i * 3.24).toFixed(2)}" y="${11 - h}" width="2.04" height="${h}" rx=".65"${i < 4 ? ' class="on"' : ""}></rect>`).join("")}</svg>`;

  // One pen line, as the loading page's: a bird pulling the scribble out of a page as a thread.
  const line = (d, at, t) => `<path pathLength="100" d="${d}" style="--at:${at}s;--t:${t}s"/>`;
  const art = `<svg class="cp-art" aria-hidden="true" viewBox="6 14 212 102" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
    ${line("M14 24C44 21 84 22 116 24C119 48 119 80 116 104C82 107 46 106 15 104C12 78 12 48 14 24Z", 0, .5)}
    ${line("M13 41C46 39 84 40 117 41", .45, .2)}
    <path class="dab" d="M24 32.5h.1M33 32.3h.1M42 32.2h.1" style="--at:.6s"/>
    ${line("M27 74C38 75 58 60 56 53S34 82 45 80 71 50 72 57 55 88 67 82 91 58 90 64 80 82 92 76C104 70 128 84 152 63", .65, .9)}
    ${line("M152 63L164 57C166 45 183 42 189 53C193 63 200 74 209 88C200 93 190 95 182 94C168 92 162 80 164 67L152 63", 1.5, .5)}
    <path class="dab" d="M175 56h.1" style="--at:1.9s"/>
    ${line("M178 70C183 79 192 82 200 80", 1.9, .2)}${line("M177 94L172 107", 2, .1)}${line("M189 94L188 107", 2.05, .1)}${line("M166 107.5C172 107 180 107 195 107.5", 2.1, .15)}
  </svg>`;

  const menu = (id) => {
    const m = MENUS[id];
    return `<div class="fb-menu pk-menu pk-menu--up" role="menu" aria-label="${m.label}"><div class="fb-list">${m.rows.map((r) => r.div !== undefined ? `<div class="pk-div" role="separator">${r.div}</div>` : `<button class="fb-row fb-row--one${st.pick[id] === r.v ? " is-on" : ""}${r.n ? " is-off" : ""}" type="button" role="menuitemradio" aria-checked="${st.pick[id] === r.v}" data-set="${id}" data-v="${r.v}">${r.f ? av(r.f) : r.i ? I(r.i) : ""}<span class="fb-nm">${r.t}</span>${r.n ? `<span class="fb-n">${r.n}</span>` : ""}<span class="fb-on">${st.pick[id] === r.v ? I("check") : ""}</span></button>`).join("")}</div></div>`;
  };
  const chip = (id, face) => `<span class="pk"><button class="opt" type="button" aria-haspopup="menu" aria-expanded="${st.open === id}" aria-label="${MENUS[id].label}: ${st.pick[id]}" data-open="${id}">${face}</button>${st.open === id ? menu(id) : ""}</span>`;
  const v = (t, strong) => `<span class="opt-v${strong ? " opt-v--strong" : ""}">${t}</span>`;

  const threads = () => {
    const find = st.q.trim().toLowerCase();
    const xs = THREADS.filter((t) => !find || `${t.title} ${t.name} ${t.where}`.toLowerCase().includes(find));
    const row = (t) => `<button class="fb-row${t.id === st.thread ? " fb-row--one is-on" : ""}" type="button" role="menuitemradio" aria-checked="${t.id === st.thread}" data-thread="${t.id}">${av(t.agent, "av--sm", t.state)}<span class="fb-nm fb-nm--two"><span class="fb-nm-t clip">${t.title}</span><span class="fb-sub">${t.name} · ${t.where}</span></span><time>${t.at}</time></button>`;
    const part = (label, state) => { const l = xs.filter((t) => t.state === state); return l.length ? `<div class="pk-div" role="separator">${label}</div>${l.map(row).join("")}` : ""; };
    return `<div class="fb-menu pk-menu cp-threads" role="menu" aria-label="Threads"><label class="fb-find">${I("search")}<input type="search" placeholder="Find a thread" aria-label="Find a thread" value="${st.q}" data-find></label><div class="fb-list">${find ? "" : `<button class="fb-row" type="button" data-new>${I("plus")}<span class="fb-nm">New thread</span></button>`}${xs.length ? part("Needs you", "needs") + part("Working", "working") + part("Earlier") : '<p class="fb-none">No thread called that.</p>'}</div></div>`;
  };

  const panel = document.getElementById("panel");
  function draw() {
    const t = THREADS.find((x) => x.id === st.thread);
    const agent = t ? t.agent : st.pick.agent === "codex" ? "codex" : "claude";
    const top = `<header class="cp-top"><button class="cp-me" type="button" aria-label="Account" title="Account">${document.getElementById("mascot").innerHTML}</button>
      <button class="cp-pick" type="button" aria-haspopup="menu" aria-expanded="${st.open === "threads"}" data-open="threads">${t ? av(t.agent, "av--xs", t.state) : ""}<span>${t ? t.title : "New thread"}</span>${I("down")}</button><span class="cp-gap"></span>
      ${t ? `<button class="icon-btn" type="button" aria-label="Open in agentbook" title="Open in agentbook">${I("external")}</button><button class="icon-btn" type="button" aria-label="New thread" title="New thread" data-new>${I("pencil")}</button>` : ""}</header>`;
    const said = (m) => m.you ? `<div class="cp-you">${m.you}</div>` : m.step ? `<div class="cp-step">${I("screen")}${m.step}</div>` : `<div class="cp-say">${m.say.map((p) => `<p>${p}</p>`).join("")}</div>`;
    const convo = !t ? art : t.id === "egret" ? SAID.map(said).join("") : `<div class="cp-you">${t.title}</div>`;
    const opts = [
      t ? "" : `<span class="pk"><button class="opt ps-save" type="button" aria-label="Preset" title="Preset">${I("bookmarkOff")}</button></span>`,
      t ? `<span class="pk"><button class="opt" type="button" aria-label="Agent: ${t.name}">${av(t.agent)}${v(t.name, true)}</button></span>` : chip("agent", `${av(agent)}${v(agent === "codex" ? "Codex" : "Claude", true)}<span class="opt-sub">@ orchard</span>`),
      `<span class="opt-pair">${chip("model", v(st.pick.model, true))}<span class="pk"><button class="opt" type="button" aria-label="Effort: extra high" title="Effort: extra high">${meter}</button></span></span>`,
      chip("mode", I("hand") + v(st.pick.mode)),
      t ? "" : `<span class="opt-pair">${chip("ws", I(st.pick.ws === "dashy" || st.pick.ws === "No workspace" ? "folder" : "repo") + v(st.pick.ws, true))}<span class="opt-slash" aria-hidden="true">/</span>${chip("branch", I("branch") + v(st.pick.branch))}</span>`,
      t ? "" : chip("page", I("home") + v(st.pick.page)),
      chip("browser", I("screen") + v(`Browser: ${st.pick.browser}`)),
    ].join("");
    const foot = `<div class="cp-foot"><section class="card compose compose--rail"><div class="compose-row"><div class="text-box"><ab-box contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message" data-ph="${t ? `Ask ${t.name}` : "Ask"} about ${SITE}"></ab-box><div class="text-acts">
      <button class="icon-btn" type="button" aria-label="Point to page" title="Point to page">${I("target")}</button><button class="icon-btn" type="button" aria-label="Screenshot" title="Screenshot">${I("camera")}</button><button class="icon-btn" type="button" aria-label="Attach files" title="Attach files">${I("clip")}</button>
      <button class="compose-send" type="button">${I("arrowUp")}<span class="q-lbl">${t ? "Send" : "Start"}</span></button></div></div></div>
      <div class="compose-bar"><div class="compose-opts"><div class="launch-opts" role="group" aria-label="Thread settings">${opts}</div></div></div></section></div>`;
    panel.innerHTML = `${top}<div class="cp-mid">${convo}</div>${foot}${st.open === "threads" ? threads() : ""}`;
    // A menu stays inside the panel.
    const m = panel.querySelector(".pk-menu--up");
    if (m) m.style.left = `${Math.min(0, panel.getBoundingClientRect().right - 14 - m.getBoundingClientRect().right)}px`;
    for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === st.view));
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b?.dataset.view) see(b.dataset.view);
    else if (b?.dataset.open) st.open = st.open === b.dataset.open ? null : b.dataset.open;
    else if (b?.dataset.thread) Object.assign(st, { thread: b.dataset.thread, open: null, q: "", view: "thread" });
    else if (b && "new" in b.dataset) Object.assign(st, { thread: null, open: null, q: "", view: "new" });
    else if (b?.dataset.set) { if (b.dataset.v !== "+" && !b.classList.contains("is-off")) st.pick[b.dataset.set] = b.dataset.v; st.open = null; }
    else if (e.target.closest(".fb-menu, ab-box") || !st.open) return;
    else st.open = null;
    draw();
  });
  document.addEventListener("input", (e) => {
    if (!e.target.matches("[data-find]")) return;
    st.q = e.target.value;
    draw();
    const f = panel.querySelector("[data-find]");
    f.focus();
    f.setSelectionRange(st.q.length, st.q.length);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && st.open) { st.open = null; draw(); } });
  document.querySelector(".mk-page").innerHTML = `<div class="pg-top"><b>${SITE}/orders</b></div><div class="pg-in"><h2>Orders</h2>${Array.from({ length: 14 }, (_, i) => `<div class="pg-row"><span>#${4187 - i}</span><i style="width:${45 + ((i * 29) % 40)}%"></i><i></i><i style="width:60%"></i></div>`).join("")}</div>`;
  draw();
}
