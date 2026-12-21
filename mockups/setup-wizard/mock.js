// The setup wizard, drawn from one state: #theme, #agents, #history, #mode and #done start on those. The machine, its
// agents, their past sessions and the folders are made up.
{
  const $ = (s, at = document) => at.querySelector(s);
  const i = (n, cls = "") => `<svg class="i${cls ? ` ${cls}` : ""}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const plural = (n, w) => `${n.toLocaleString("en-US")} ${w}${n === 1 ? "" : "s"}`;
  const STEPS = [["theme", "Theme"], ["agents", "Agents"], ["history", "History"], ["mode", "Mode"]];
  const MACHINE = "orchard";
  const TODAY = new Date("2026-12-21T12:00:00");
  const DAYS = 60;
  const S = {
    step: 0,
    theme: "original",
    color: "system",
    agents: [
      { k: "claude", name: "Claude Code", found: true, on: true, keeps: 30, about: "Anthropic's coding agent. agentbook adds a plugin that shows sessions live." },
      { k: "codex", name: "Codex", found: true, on: true, about: "OpenAI's coding agent. Codex gets agentbook's tools in ~/.codex/config.toml." },
      { k: "hermes", name: "Hermes", about: "Nous Research's open-source agent.", then: "Installed. Run hermes setup to pick a model." },
      { k: "grok", name: "Grok", about: "xAI's coding agent, in the terminal.", then: "Installed. Run grok login to sign in." },
      { k: "antigravity", name: "Antigravity", about: "Google's coding agent, in the terminal.", then: "Installed. Run agy once to sign in to Google." },
      { k: "dsh", name: "DeepSeek Harness", fails: true, about: "DeepSeek's open-source agent harness.", then: "Installed. Add a model and API key in DeepSeek Harness." },
    ],
    range: 30,
    skip: new Set(), // agents followed but left out of the import
    outFolders: new Set(),
    folders: false,
    gpt: true,
    terminals: true, // the opposite of Settings' Hide terminal threads (private_terminals)
    mode: "cards",
    done: 0,
  };
  const COLORS = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
  const RANGES = [[1, "Today"], [7, "7 days"], [30, "30 days"], [null, "All"]];
  const MODES = [
    ["cards", "cards", "Cards", "A social feed to keep tabs on everything your agents do.", ["X", "Facebook"]],
    ["compact", "steps", "Compact", "For getting through a lot fast: one line per thread, and you answer right in the list.", ["Linear", "Gmail"]],
    ["board", "board", "Board", "A kanban board for overseeing a bunch of agents at the same time.", ["Trello", "Vibe Kanban"]],
    ["inbox", "inbox", "Inbox", "For clearing what needs you: only what's new or waiting, one at a time.", ["Superhuman"]],
    ["pictures", "image", "Pictures", "For visual thinkers: a wall of what your agents made.", ["Pinterest"]],
    ["workbench", "split", "Workbench", "For hands-on coding: the conversation beside the diffs, a terminal and a preview.", ["Conductor", "Cursor"]],
    ["chat", "comment", "Chat", "For talking things through, one conversation per thread.", ["Slack", "iMessage", "ChatGPT"]],
  ];
  // What each step is for, and where its choice changes later: the one screen in agentbook that explains itself.
  const LEDE = {
    theme: "Choose the look of your agentbook.",
    agents: "Connect your agents.",
    history: "Import your existing session history.",
    mode: "Pick how you like to work.",
  };
  const LATER = {
    theme: "Change any time in Settings.",
    agents: "Add agents and machines any time from Agents.",
    history: `Skip leaves past sessions on ${MACHINE}.`,
    mode: "Switch any time from Mode in the sidebar.",
  };
  const FOLDERS = ["~/code/web", "~/code/api", "~/code/mobile", "~/code/infra", "~/notes", "~/code/site", "~/scratch"];
  const GPT = { pages: 38, sites: 4 };

  // ---------- made-up past sessions: [agent, days back, folder] ----------
  const SESSIONS = (() => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out = [];
    const folder = () => { const r = rnd(); return r < 0.34 ? 0 : r < 0.56 ? 1 : r < 0.7 ? 2 : r < 0.8 ? 3 : r < 0.88 ? 4 : r < 0.95 ? 5 : 6; };
    for (let d = 0; d < DAYS; d++) {
      const day = new Date(TODAY); day.setDate(day.getDate() - d);
      const weekend = day.getDay() === 0 || day.getDay() === 6;
      if (d < 30) for (let n = Math.round((weekend ? 1 : 7) + rnd() * (weekend ? 4 : 13)); n > 0; n--) out.push(["claude", d, folder()]);
      for (let n = Math.round(rnd() * (weekend ? 2 : 5) * (d < 40 ? 1 : 0.5)); n > 0; n--) out.push(["codex", d, folder()]);
    }
    return out;
  })();
  const agent = (k) => S.agents.find((a) => a.k === k);
  const following = (k) => !!agent(k)?.found && !!agent(k)?.on;
  const inRange = (d, r = S.range) => r == null || d < r;
  const picked = () => SESSIONS.filter(([a, d, f]) => following(a) && !S.skip.has(a) && inRange(d) && !S.outFolders.has(f));
  const count = (k, list) => list.filter(([a]) => a === k).length;
  const pastOf = (k) => SESSIONS.filter(([a]) => a === k).length;
  const dayLabel = (back) => { const d = new Date(TODAY); d.setDate(d.getDate() - back); return d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
  const theme = (id = S.theme) => THEMES.find((t) => t.id === id);

  // ---------- theme: the whole page changes with the pick ----------
  const apply = () => {
    const root = document.documentElement, t = theme();
    if (t.form) { root.dataset.edition = t.id; root.dataset.form = t.form; } else { delete root.dataset.edition; delete root.dataset.form; }
    if (S.color === "system") delete root.dataset.theme; else root.dataset.theme = S.color;
  };
  const logo = (t) => t.word
    ? `<span class="edition-logo" aria-hidden="true" style="background-color:${t.tile};color:${t.ink}"><img src="${t.art}" alt=""><span style="mask-image:url('${t.word}');-webkit-mask-image:url('${t.word}')"></span></span>`
    : `<span class="edition-logo" aria-hidden="true"><img src="${t.art}" alt=""><b>agentbook</b></span>`;
  const seg = (name, list, on, attr) => `<div class="theme-pick" role="group" aria-label="${name}">${list.map(([k, l]) => `<button type="button" ${attr}="${k}" aria-pressed="${on === k}"${on === k ? ' class="is-on"' : ""}>${l}</button>`).join("")}</div>`;
  const themeStep = () => `
    <div class="edition-grid sw-themes" role="group" aria-label="Theme">${THEMES.map((t) => `<button type="button" data-theme-id="${t.id}" aria-pressed="${t.id === S.theme}">${logo(t)}<span class="edition-name">${t.name}${t.id === S.theme ? i("check") : ""}</span></button>`).join("")}</div>
    <div class="sw-line"><span>Color mode</span>${seg("Color mode", COLORS, S.color, "data-color")}</div>`;

  // ---------- agents: what this machine has, a switch each; what it doesn't, Install ----------
  const sw = (k, on, label) => `<label class="switch switch--flush sw-sw"><input type="checkbox" role="switch" aria-label="${label}" data-follow="${k}"${on ? " checked" : ""}><span class="track" aria-hidden="true"></span></label>`;
  const agentRow = (a) => {
    const n = pastOf(a.k);
    let sub = a.about, end = "";
    if (a.inst === "installing") { sub = `<span class="sw-busy">Installing on ${MACHINE}…</span>`; end = `<span class="sw-spin" role="img" aria-label="Installing"></span>`; }
    else if (a.inst === "failed") { sub = `<span class="sw-err">Couldn't install: registry.npmjs.org didn't answer.</span>`; end = `<button class="btn btn--sm btn--line" type="button" data-install="${a.k}">Retry</button>`; }
    else if (a.found) { if (a.fresh) sub = `<span class="sw-then">${a.then}</span>`; end = `${n ? `<span class="sw-n">${plural(n, "session")}</span>` : ""}${sw(a.k, a.on, `Follow ${a.name}`)}`; }
    else end = `<button class="btn btn--sm btn--line" type="button" data-install="${a.k}">${i("download")}Install</button>`;
    return `<li class="sw-agent${a.found && !a.on ? " is-off" : ""}"><img class="sw-bird" src="${BIRDS[a.k]}" alt=""><span class="sw-what"><b>${a.name}</b><span class="sw-sub">${sub}</span></span><span class="sw-end">${end}</span></li>`;
  };
  const agentsStep = () => {
    const found = S.agents.filter((a) => a.found || a.inst), rest = S.agents.filter((a) => !a.found && !a.inst);
    return `<section class="card sw-card"><h3 class="sw-mach">${i("laptop")}${MACHINE}</h3><ul class="sw-list">${[...found, ...rest].map(agentRow).join("")}</ul></section>
    <section class="card sw-card sw-gpt"><ul class="sw-list"><li class="sw-agent${S.terminals ? "" : " is-off"}"><span class="sw-gpt-mark" aria-hidden="true">${i("terminal")}</span><span class="sw-what"><b>Include terminal threads</b><span class="sw-sub">Any session you start outside agentbook shows on your feed. Recommended.</span></span><span class="sw-end"><label class="switch switch--flush sw-sw"><input type="checkbox" role="switch" aria-label="Include terminal threads" data-terminals${S.terminals ? " checked" : ""}><span class="track" aria-hidden="true"></span></label></span></li></ul></section>`;
  };

  // ---------- history: how far back, on the chart; which agents and folders ----------
  const chart = () => {
    const W = 600, H = 76, gap = 2, bw = W / DAYS - gap;
    const ks = S.agents.filter((a) => following(a.k)).map((a) => a.k);
    const per = Array.from({ length: DAYS }, () => Object.fromEntries(ks.map((k) => [k, 0])));
    for (const [a, d, f] of SESSIONS) if (ks.includes(a) && !S.outFolders.has(f)) per[d][a]++;
    const max = Math.max(1, ...per.map((d) => Object.values(d).reduce((x, y) => x + y, 0)));
    let bars = "";
    for (let d = 0; d < DAYS; d++) {
      const x = W - (d + 1) * (bw + gap) + gap;
      let y = H, any = false;
      for (const k of ks) {
        const v = per[d][k];
        if (!v) continue;
        any = true;
        const h = Math.max(1.5, (v / max) * (H - 8));
        y -= h;
        bars += `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="1.5" fill="${HUES[k]}" opacity="${inRange(d) && !S.skip.has(k) ? 1 : 0.16}"/>`;
      }
      if (!any) bars += `<rect x="${x.toFixed(2)}" y="${H - 1.5}" width="${bw.toFixed(2)}" height="1.5" fill="var(--line-2)"/>`;
    }
    const keeper = S.agents.find((a) => a.keeps && following(a.k));
    const kx = keeper ? W - keeper.keeps * (bw + gap) + gap / 2 : 0;
    const hx = S.range != null && S.range < DAYS ? W - S.range * (bw + gap) + gap / 2 - 1 : null;
    return `<div class="ob-chart sw-chart">
      ${keeper ? `<span class="ob-keep" style="right:${((keeper.keeps / DAYS) * 100).toFixed(1)}%">${keeper.name} deletes sessions after ${keeper.keeps} days</span>` : ""}
      <div class="sw-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Past sessions per day" data-chart>
        ${bars}
        ${keeper ? `<line x1="${kx}" x2="${kx}" y1="2" y2="${H}" stroke="var(--ink-3)" stroke-dasharray="2 3" stroke-width="1" vector-effect="non-scaling-stroke"/>` : ""}
        ${hx != null ? `<rect x="${hx}" y="0" width="${W - hx}" height="${H}" rx="4" fill="color-mix(in srgb, var(--ink) 5%, transparent)"/><line x1="${hx}" x2="${hx}" y1="-4" y2="${H + 2}" stroke="var(--ink)" stroke-width="1.5" vector-effect="non-scaling-stroke"/>` : ""}
      </svg>${hx != null ? `<i class="sw-grip" style="left:${(((hx + 1) / W) * 100).toFixed(2)}%"></i>` : ""}</div>
      <div class="ob-axis">${[DAYS - 1, 45, 30, 15].map((d) => `<span>${dayLabel(d)}</span>`).join("")}<span>Today</span></div>
    </div>`;
  };
  const historyStep = () => {
    const ks = S.agents.filter((a) => following(a.k) && pastOf(a.k));
    if (!ks.length) return `<section class="card sw-card sw-none"><p>No past sessions on ${MACHINE}.</p></section>`;
    const list = picked();
    const all = SESSIONS.filter(([a, d, f]) => following(a) && inRange(d) && !S.outFolders.has(f));
    const perFolder = FOLDERS.map((name, f) => [name, SESSIONS.filter(([a, d, g]) => g === f && following(a) && !S.skip.has(a) && inRange(d)).length]).filter(([, n]) => n);
    const left = perFolder.filter(([name]) => !S.outFolders.has(FOLDERS.indexOf(name))).length;
    return `<section class="card sw-card">
      <div class="sw-hist-h"><b class="sw-total">${plural(list.length, "thread")}</b><span class="sw-from">${S.range == null ? "" : `since ${dayLabel(S.range - 1)}`}</span>
      <div class="seg sw-range" role="group" aria-label="How far back">${RANGES.map(([d, l]) => `<button type="button" data-range="${d}"${S.range === d ? ' class="is-on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join("")}</div></div>
      ${chart()}
      <div class="sw-picks">${ks.map((a) => `<button type="button" class="ob-pick${S.skip.has(a.k) ? " is-out" : ""}" style="--hue:${HUES[a.k]}" data-skip="${a.k}" aria-pressed="${!S.skip.has(a.k)}"><i></i>${a.name}<span class="k">${count(a.k, all).toLocaleString("en-US")}</span></button>`).join("")}
        <button type="button" class="sw-fold" data-folders aria-expanded="${S.folders}">${i("folder")}${left < perFolder.length ? `${left} of ${plural(perFolder.length, "folder")}` : plural(perFolder.length, "folder")}${i("down", "sw-down")}</button></div>
      ${S.folders ? `<ul class="sw-folders">${perFolder.map(([name, n]) => { const f = FOLDERS.indexOf(name); return `<li><label class="${S.outFolders.has(f) ? "is-out" : ""}"><input type="checkbox" data-folder="${f}"${S.outFolders.has(f) ? "" : " checked"}><span class="mono">${name}</span><span class="k">${n}</span></label></li>`; }).join("")}</ul>` : ""}
    </section>
    ${following("codex") ? `<section class="card sw-card sw-gpt"><ul class="sw-list"><li class="sw-agent${S.gpt ? "" : " is-off"}"><span class="sw-gpt-mark" aria-hidden="true">${i("comment")}</span><span class="sw-what"><b>ChatGPT</b><span class="sw-sub">Pages and sites you made in ChatGPT, read through Codex. They land in Artifacts.</span></span><span class="sw-end"><span class="sw-n">${GPT.pages} pages · ${GPT.sites} sites</span><label class="switch switch--flush sw-sw"><input type="checkbox" role="switch" aria-label="Import from ChatGPT" data-gpt${S.gpt ? " checked" : ""}><span class="track" aria-hidden="true"></span></label></span></li></ul></section>` : ""}`;
  };

  // ---------- mode: the seven, each drawn small in the theme's own colors ----------
  const r = (x, y, w, h, c, rx = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${c}"/>`;
  const o = (x, y, rad, c) => `<circle cx="${x}" cy="${y}" r="${rad}" class="${c}"/>`;
  const A = ["k-a1", "k-a2", "k-a3", "k-a4"];
  const DRAW = {
    cards: () => r(0, 0, 200, 125, "k-bg", 0) + [0, 1, 2, 3].map((j) => r(10, 12 + j * 9, 30, 4, j ? "k-faint" : "k-ink")).join("") +
      [[12, 52], [70, 52]].map(([y, h], j) => r(52, y, 136, h, "k-card", 5) + o(62, y + 10, 5, A[j]) + r(71, y + 7, 40, 3.5, "k-ink") + r(71, y + 13, 24, 2.5, "k-faint") + r(60, y + 21, 112, 3, "k-line") + r(60, y + 27, 90, 3, "k-line") + (j ? "" : r(60, y + 35, 120, 10, "k-sun", 3))).join(""),
    compact: () => r(0, 0, 200, 125, "k-bg", 0) + r(22, 10, 156, 108, "k-card", 5) +
      [0, 1, 2, 3, 4, 5, 6, 7].map((j) => { const y = 18 + j * 12 + (j > 2 ? 9 : 0); return o(32, y + 2, 2.6, A[j % 4]) + r(40, y, [70, 52, 88, 60, 76, 46, 64, 80][j], 3.5, j < 2 ? "k-ink" : "k-line") + r(150, y, 18, 3, "k-faint"); }).join("") +
      r(38, 51, 132, 7, "k-sun", 2),
    board: () => r(0, 0, 200, 125, "k-bg", 0) + [3, 2, 1, 2].map((n, c) => r(8 + c * 47.5, 10, 42, 106, "k-well", 4) + r(13 + c * 47.5, 15, 16, 3, "k-faint") +
      Array.from({ length: n }, (_, j) => r(12 + c * 47.5, 24 + j * 24, 34, 20, c === 2 ? "k-sun" : "k-card", 3) + o(18 + c * 47.5, 30 + j * 24, 2.5, A[(c + j) % 4]) + r(23 + c * 47.5, 29 + j * 24, 18, 2.5, "k-ink") + r(16 + c * 47.5, 36 + j * 24, 24, 2, "k-line")).join("")).join(""),
    inbox: () => r(0, 0, 200, 125, "k-bg", 0) + r(22, 10, 156, 108, "k-card", 5) +
      [0, 1, 2, 3, 4, 5, 6].map((j) => { const y = 19 + j * 14; const un = j < 3; return (j ? r(30, y - 6, 140, 0.8, "k-line", 0) : "") + (un ? o(32, y + 3, 2.4, "k-dot") : "") + o(44, y + 3, 4.5, A[j % 4]) + r(53, y, [56, 70, 44, 60, 50, 66, 40][j], 3.5, un ? "k-ink" : "k-faint") + r(53, y + 5.5, [80, 64, 90, 72, 84, 58, 76][j], 2.5, "k-line") + r(156, y, 12, 3, "k-faint"); }).join(""),
    pictures: () => r(0, 0, 200, 125, "k-bg", 0) + [[[10, 34], [48, 26], [78, 40]], [[10, 48], [62, 30], [96, 22]], [[10, 26], [40, 44], [88, 30]], [[10, 38], [52, 34], [90, 28]]].map((col, c) =>
      col.map(([y, h], j) => r(14 + c * 44, y, 40, h, j === 0 && c === 1 ? "k-sun" : ["k-p1", "k-p2", "k-p3", "k-p4"][(c + j) % 4], 4)).join("")).join(""),
    workbench: () => r(0, 0, 200, 125, "k-bg", 0) + r(0, 0, 52, 125, "k-card", 0) + r(52, 0, 0.8, 125, "k-line", 0) +
      [0, 1, 2, 3, 4, 5, 6].map((j) => (j === 1 ? r(4, 8 + j * 12 - 3, 44, 10, "k-well", 2) : "") + o(10, 10 + j * 12, 2.4, A[j % 4]) + r(16, 9 + j * 12, [26, 22, 30, 18, 24, 28, 20][j], 2.5, j === 1 ? "k-ink" : "k-faint")).join("") +
      r(64, 12, 60, 4, "k-ink") + [0, 1, 2, 3].map((j) => r(64, 26 + j * 16, [118, 96, 108, 80][j], 3, "k-line") + r(64, 32 + j * 16, [90, 110, 70, 100][j], 3, "k-line")).join("") + r(64, 98, 124, 16, "k-card", 4) + r(150, 6, 0.8, 0, "k-line"),
    chat: () => r(0, 0, 200, 125, "k-bg", 0) + r(0, 0, 66, 125, "k-card", 0) + r(66, 0, 0.8, 125, "k-line", 0) +
      [0, 1, 2, 3, 4, 5].map((j) => (j === 0 ? r(3, 5, 60, 18, "k-well", 3) : "") + o(13, 14 + j * 19, 5, A[j % 4]) + r(22, 10 + j * 19, [26, 32, 22, 30, 24, 28][j], 3, "k-ink") + r(22, 16 + j * 19, [36, 30, 38, 26, 34, 32][j], 2.5, "k-faint")).join("") +
      r(76, 14, 70, 14, "k-card", 6) + r(118, 34, 72, 14, "k-mine", 6) + r(76, 54, 86, 22, "k-card", 6) + r(132, 82, 58, 12, "k-mine", 6) + r(76, 104, 114, 13, "k-card", 6),
  };
  const drawing = (k) => `<svg class="sw-draw" viewBox="0 0 200 125" aria-hidden="true">${DRAW[k]()}</svg>`;
  const names = (xs) => xs.map((x) => `<b>${x}</b>`).join(xs.length > 2 ? ", " : " or ").replace(/, (?=[^,]*$)/, " or ");
  const modeStep = () => `<div class="sw-modes" role="group" aria-label="Mode">${MODES.map(([k, ic, l, what, like]) => `<button type="button" data-mode="${k}" aria-pressed="${S.mode === k}"><span class="sw-mode-pic">${drawing(k)}</span><span class="sw-mode-t"><span class="sw-mode-name">${i(ic)}${l}${S.mode === k ? i("check", "sw-ok") : ""}</span><span class="sw-mode-what">${what}</span><span class="sw-mode-like">If you're used to ${names(like)}.</span></span></button>`).join("")}</div>`;

  // ---------- done: the app opens in your mode, and your past comes in ----------
  const total = () => picked().length;
  const doneStep = () => {
    const list = picked(), n = list.length, at = Math.min(S.done, n);
    const by = S.agents.filter((a) => count(a.k, list)).map((a) => { const t = count(a.k, list); return [a, Math.min(t, Math.round((at / Math.max(n, 1)) * t)), t]; });
    const card = !n ? "" : at >= n
      ? `<section class="card ob-card sw-prog"><div class="ob-done"><span class="tick">${i("check")}</span><div><p><b>Brought in ${plural(n, "thread")} from ${MACHINE}.</b></p></div></div></section>`
      : `<section class="card ob-card sw-prog"><div class="ob-prog-h"><b>Bringing in ${plural(n, "thread")} from ${MACHINE}</b><span class="r">${at.toLocaleString("en-US")} of ${n.toLocaleString("en-US")}</span></div><div class="ob-bar"><i style="width:${Math.round((at / n) * 100)}%"></i></div><div class="ob-prog">${by.map(([a, d, t]) => `<div class="ob-prog-row"><img class="sw-bird sw-bird--xs" src="${BIRDS[a.k]}" alt=""><span>${a.name}</span><span class="k${d >= t ? " ok" : ""}">${d.toLocaleString("en-US")} of ${t.toLocaleString("en-US")}</span></div>`).join("")}</div></section>`;
    return `<div class="sw-app">${drawing(S.mode)}${card}</div>`;
  };

  // ---------- the page ----------
  const route = () => { const k = location.hash.slice(1); const j = STEPS.findIndex(([s]) => s === k); return k === "done" ? 4 : j < 0 ? 0 : j; };
  const foot = () => `<span class="sw-later">${LATER[STEPS[S.step][0]]}</span><span class="sw-acts">${acts()}</span>`;
  const acts = () => {
    if (S.step === 2) {
      const n = picked().length + (following("codex") && S.gpt ? 1 : 0);
      return n ? `<button class="btn btn--ghost" type="button" data-go="3" data-skip-import>Skip</button><button class="btn btn--dark sw-next" type="button" data-go="3">Import</button>` : `<button class="btn btn--dark sw-next" type="button" data-go="3">Next</button>`;
    }
    if (S.step === 3) return `<button class="btn btn--dark sw-next" type="button" data-go="4">Open agentbook</button>`;
    return `<button class="btn btn--dark sw-next" type="button" data-go="${S.step + 1}">Next</button>`;
  };
  const steps = () => `<nav class="sw-steps" aria-label="Setup">${STEPS.map(([k, l], j) => `<a href="#${k}"${j === S.step ? ' aria-current="step"' : ""}${j < S.step ? ' class="is-done"' : ""}>${l}${j < S.step ? i("check") : ""}</a>`).join("")}</nav>`;
  const BODY = [themeStep, agentsStep, historyStep, modeStep];
  const render = () => {
    apply();
    const done = S.step === 4;
    $("#app").innerHTML = `<header class="top top--ob"><div class="top-left"><span class="wordmark">agentbook</span></div><div class="top-right"><span class="me"><span class="av av--sm you">D</span></span></div></header>
      ${done ? `<main class="sw-page sw-page--done">${doneStep()}</main>` : `<main class="sw-page" data-step="${STEPS[S.step][0]}">${steps()}<p class="sw-lede">${LEDE[STEPS[S.step][0]]}</p><div class="sw-body">${BODY[S.step]()}</div><footer class="sw-foot">${foot()}</footer></main>`}
      <nav class="sw-mk${done ? " is-done" : ""}" aria-label="Mock"><span>Mock</span><a href="#theme" data-reset>Start over</a></nav>`;
    const cur = $(".sw-steps [aria-current]");
    if (cur) { const nav = cur.parentElement; nav.scrollLeft = cur.offsetLeft - (nav.clientWidth - cur.offsetWidth) / 2; }
  };
  const go = (step) => { location.hash = step === 4 ? "done" : STEPS[step][0]; };
  window.addEventListener("hashchange", () => { S.step = route(); if (S.step === 4) tick(); render(); scrollTo(0, 0); });

  // The import, as the app's progress card counts it.
  let timer = null;
  const tick = () => {
    clearInterval(timer);
    S.done = 0;
    timer = setInterval(() => { S.done += Math.ceil(total() / 18); if (S.done >= total()) clearInterval(timer); if (S.step === 4) render(); }, 260);
  };
  const install = (k) => {
    const a = agent(k);
    a.inst = "installing";
    render();
    setTimeout(() => {
      if (a.fails) { a.fails = false; a.inst = "failed"; }
      else { a.inst = null; a.found = true; a.on = true; a.fresh = true; }
      if (S.step === 1) render();
    }, 2600);
  };

  document.addEventListener("click", (e) => {
    const t = e.target.closest("button, a");
    if (!t) return;
    const d = t.dataset;
    if (d.reset !== undefined) { Object.assign(S, { theme: "original", color: "system", range: 30, mode: "cards", gpt: true, folders: false }); S.skip.clear(); S.outFolders.clear(); for (const a of S.agents) { a.inst = null; if (["hermes", "grok", "antigravity", "dsh"].includes(a.k)) { a.found = false; a.fresh = false; } else a.on = true; } agent("dsh").fails = true; if (location.hash === "#theme") render(); return; }
    if (d.themeId) { S.theme = d.themeId; return render(); }
    if (d.color) { S.color = d.color; return render(); }
    if (d.install) return install(d.install);
    if (d.range) { S.range = d.range === "null" ? null : Number(d.range); return render(); }
    if (d.skip) { S.skip.has(d.skip) ? S.skip.delete(d.skip) : S.skip.add(d.skip); return render(); }
    if (d.folders !== undefined) { S.folders = !S.folders; return render(); }
    if (d.mode) { S.mode = d.mode; return render(); }
    if (d.skipImport !== undefined) { S.skip = new Set(S.agents.map((a) => a.k)); S.gpt = false; }
    if (d.go) go(Number(d.go));
  });
  document.addEventListener("change", (e) => {
    const t = e.target, d = t.dataset;
    if (d.follow) { agent(d.follow).on = t.checked; render(); }
    if (d.folder) { const f = Number(d.folder); t.checked ? S.outFolders.delete(f) : S.outFolders.add(f); render(); }
    if (d.gpt !== undefined) { S.gpt = t.checked; render(); }
    if (d.terminals !== undefined) { S.terminals = t.checked; render(); }
  });
  // Dragging on the chart moves where the import starts.
  let dragging = false;
  const at = (e) => { const b = $("[data-chart]").getBoundingClientRect(); return Math.max(1, Math.min(DAYS, Math.round(((b.right - e.clientX) / b.width) * DAYS))); };
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest(".sw-chart")) return; dragging = true; S.range = at(e); render(); });
  document.addEventListener("pointermove", (e) => { if (!dragging) return; const n = at(e); if (n !== S.range) { S.range = n; render(); } });
  document.addEventListener("pointerup", () => { dragging = false; });

  S.step = route();
  if (S.step === 4) tick();
  render();
}
