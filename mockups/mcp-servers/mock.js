// The mock: one state (S), drawn again on every change. Its markup and classes are the app's own (SetRows.tsx,
// ConnPanel.tsx, ApiConnectorPanel.tsx, ModalForm.tsx, Ask.tsx), so what's new is in mock.css.
{
  const $ = (s, at = document) => at.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const i = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  let S = START();
  let view = "settings"; // settings, thread, away
  let away = null, timer = 0;
  const conn = (id) => S.conns.find((c) => c.id === id);
  const toolsOf = (c) => TOOLS[c.k] || TOOLS.other;
  const brand = (k) => `<span class="cn-brand${MARKS[k] ? ` cn-brand--${k}` : ""} cn-brand--sm">${MARKS[k] || i("plug")}</span>`;
  const go = (m) => `data-go="${esc(JSON.stringify(m))}"`;
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const LABEL = { off: "Off", on: "On", ask: "Ask first" };
  const says = (c, [name, ro]) => c.set[name] || (ro ? c.reads : c.changes);

  // ---------- the app's own pieces ----------
  const row = (name, end = "", { icon = "", sub = "", note = "", to = null, label = "", mono = false, wide = false, under = "" } = {}) =>
    `<li${wide ? ' class="is-wide"' : ""}><div class="set-line">${icon}<span class="set-what"><span class="set-name${mono ? " mono" : ""}">${to ? `<button type="button" aria-haspopup="dialog"${label ? ` aria-label="${esc(label)}"` : ""} ${go(to)}>${name}</button>` : name}</span>${sub ? `<span class="set-sub">${sub}</span>` : ""}${note ? `<small>${note}</small>` : ""}</span><span class="set-end">${end}${to ? i("next") : ""}</span></div>${under}</li>`;
  const rows = (list) => `<ul class="set-rows">${list.filter(Boolean).join("")}</ul>`;
  const sw = (name, on, attrs, mono) => `<li><label class="switch switch--flush set-line"><span class="set-what"><span class="set-name${mono ? " mono" : ""}">${esc(name)}</span></span><input type="checkbox" role="switch" ${attrs}${on ? " checked" : ""}><span class="track" aria-hidden="true"></span></label></li>`;
  const seg = (c, what, label) => `<span class="seg" role="radiogroup" aria-label="${label}">${["off", "on", "ask"].map((v) => `<button type="button" role="radio" aria-checked="${c[what] === v}"${c[what] === v ? ' class="is-on"' : ""} data-seg="${what}:${v}">${LABEL[v]}</button>`).join("")}</span>`;
  const head = (title, { mark = "", back = null } = {}) => `<header class="viewer-h">${back ? `<button class="icon-btn modal-back" type="button" aria-label="Back" ${go(back)}>${i("back")}</button>` : ""}${mark}<b class="viewer-t">${esc(title)}</b><button class="icon-btn" type="button" aria-label="Close" data-close>${i("x")}</button></header>`;
  const field = (label, name, { ph = "", type = "text", value = "", get = "", req = true } = {}) => `<label class="field"><span class="field-h">${label}${get}</span><input name="${name}" type="${type}" placeholder="${esc(ph)}" value="${esc(value)}" autocomplete="off" spellcheck="false"${req ? " required" : ""}></label>`;
  const form = (at, body, button) => `<form class="modal-form" data-form="${at}"><div class="modal-body">${body}${S.err ? `<p class="auth-err modal-err" role="alert">${esc(S.err)}</p>` : ""}</div><footer class="modal-f"><span class="modal-note"></span>${button}</footer></form>`;
  const sec = (inner) => `<section class="modal-sec"><div class="stack">${inner}</div></section>`;
  const link = (href, words) => `<a href="${href}" target="_blank" rel="noopener">${words}</a>`;

  // ---------- Connectors, on your Settings ----------
  const top = () => `<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu">${i("menu")}</button><a class="wordmark" href="#list" ${go(null)}>agentbook</a></div><div class="search search--btn"><button class="search-trigger" type="button" aria-label="Search">${i("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div><div class="top-right"><button class="round search-btn" type="button" aria-label="Search">${i("search")}</button><span><a class="me" href="#list" aria-label="Demo"><span class="av av--sm you">D</span></a></span></div></header>`;
  const NAV = [["archive", "Threads"], ["download", "App"], ["status", "Appearance"], ["phone", "Phones"], ["laptop", "Browsers"], ["key", "Passkeys"], ["spark", "Post keys"], ["lock", "Vault"], ["plug", "Connectors"], ["sync", "Updates"], ["out", "Signing out"], ["x", "Delete account"]];
  const TABS = [["About"], ["Threads", 34], ["Workspaces", 6], ["Agents", 5], ["Routines", 2], ["Pipelines"], ["Machines", 3], ["Contacts", 1]];
  const onOf = (c) => toolsOf(c).filter((t) => says(c, t) !== "off").length;
  const stateOf = (c) => (c.state ? c.state : onOf(c) ? `${plural(onOf(c), "tool")} on` : "All tools off");
  const listRow = (c) =>
    row(esc(c.name), c.gone ? `<span class="chip chip--sun">Signed out</span><button class="btn btn--sm mcp-over" type="button" data-signin="${c.id}">Sign in</button>` : stateOf(c), { icon: brand(c.k), sub: c.who && !c.tasks ? esc(c.who) : "", to: c.today ? { t: "today" } : { t: "panel", id: c.id } }).replace(c.gone ? /<\/button><svg class="i" aria-hidden="true"><use href="#i-next"\/><\/svg>/ : /$^/, "</button>");
  const settings = () => `${top()}
    <section class="profile-top person-top"><div class="profile-in"><div class="prof-head"><span class="av av--hero you">D</span><div class="prof-name"><h1>Demo</h1><p class="handle"><span>@demo</span><span>Joined Oct 12, 2026</span></p><div class="prof-now"><span class="chip chip--live"><i class="pulse"></i>4 threads running</span><span class="chip chip--sun">1 needs you</span></div></div><div class="prof-acts"><button class="btn btn--line" type="button">${i("pencil")}Edit profile</button></div></div><nav class="tabs" aria-label="Profile">${TABS.map(([l, n]) => `<a href="#list">${l}${n ? `<span class="n">${n}</span>` : ""}</a>`).join("")}<a class="tab-end is-on" href="#list">${i("gear")}Settings</a></nav></div></section>
    <div class="prof-body prof-body--settings person-top"><div class="prof-col"><div><nav class="card set-nav" aria-label="Settings">${NAV.map(([ic, l]) => `<a href="#list"${l === "Connectors" ? ' class="is-on" aria-current="page"' : ""}>${i(ic)}${l}${l === "Connectors" ? `<span class="n">${S.conns.length}</span>` : ""}</a>`).join("")}</nav></div></div>
    <div class="prof-col"><div class="cn-panel"><section class="card box set" id="set-connectors"><h3>Connectors<span class="set-acts"><button class="set-act" type="button" aria-label="Add connector" ${go({ t: "add" })}>${i("plus")}Add</button></span></h3>${rows(S.conns.map(listRow))}</section></div></div></div>`;

  // ---------- Add ----------
  const URLISH = /^(https?:\/\/)?([a-z0-9-]+(\.[a-z0-9-]+)+)(:\d+)?(\/\S*)?$/i;
  const found = () => {
    const q = S.q.trim(), at = URLISH.exec(q);
    if (at) return `${rows([row(esc(at[2]), "", { icon: brand("address"), to: { t: "address", host: at[2].toLowerCase(), http: /^http:/i.test(q) }, label: `Connect ${at[2]}` })])}${S.err ? `<p class="auth-err" role="alert">${esc(S.err)}</p>` : ""}`;
    const hits = KINDS.map(([g, list]) => [g, list.filter(([, n]) => n.toLowerCase().includes(q.toLowerCase()))]).filter(([, l]) => l.length);
    if (!hits.length) return `<p class="set-none">No connector named “${esc(q)}”.</p>`;
    return hits.map(([g, list]) => `<h3 class="conn-panel-h">${g}</h3><ul class="mcp-kinds">${list.map(([k, n, how]) => `<li><button type="button" aria-label="Connect ${S.conns.some((c) => c.k === k) ? "another " : ""}${n}" data-kind="${k}|${n}|${how}">${brand(k)}<span>${n}</span>${S.conns.some((c) => c.k === k) ? `<span class="mcp-have" role="img" aria-label="Connected">${i("check")}</span>` : ""}</button></li>`).join("")}</ul>`).join("");
  };
  const finder = (name, value, ph) => `<label class="field mcp-find"><input type="search" name="${name}" value="${esc(value)}" placeholder="${ph}" aria-label="${ph}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`;

  // ---------- a server's panel, and the steps of its modal ----------
  // The tools set apart from their switch, under it: "On: create_draft, label_thread".
  const apart = (c, ro) => {
    const by = { on: [], ask: [], off: [] };
    for (const t of toolsOf(c)) if (!!t[1] === ro && c.set[t[0]] && c.set[t[0]] !== (ro ? c.reads : c.changes)) by[c.set[t[0]]].push(t[0]);
    return Object.entries(by).filter(([, l]) => l.length).map(([v, l]) => `${LABEL[v]}: ${l.slice(0, 3).map((n) => `<code>${esc(n)}</code>`).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`).join("<br>");
  };
  const STEPS = {
    add: () => `${head("Add connector")}<div class="modal-body conn-panel">${finder("q", S.q, "Search, or paste an MCP address")}<div id="found">${found()}</div></div>`,
    keys: ({ k, name }) => head(`Connect ${name}`, { mark: brand(k), back: { t: "add" } }) + form("keys", sec(`<div class="field"><span class="field-h">Redirect address${link("https://api.slack.com/apps", `Make a ${name} app`)}</span><pre class="cmd"><code>https://relay.useagentbook.com/connect</code><button class="btn btn--sm" type="button" data-copy>${i("copy")}Copy</button></pre></div>${field("Client ID", "id")}${field("Client secret", "secret", { type: "password" })}`), `<button class="btn btn--dark" type="submit">${i("external")}Sign in with ${name}</button>`),
    token: ({ host }) => head(`Connect ${host}`, { mark: brand("address"), back: { t: "add" } }) + form("token", sec(field("Token", "token", { type: "password" })), `<button class="btn btn--dark" type="submit">Connect</button>`),
    panel: ({ id }) => {
      const c = conn(id);
      const own = [
        c.gone ? row("Status", `<span class="chip chip--sun">Signed out</span><button class="btn btn--sm" type="button" data-signin="${c.id}">Sign in</button>`) : c.tasks ? row("Status", `${c.state}<button class="btn btn--sm" type="button" data-toast="Linear synced.">Sync now</button>`) : "",
        c.who ? row("Account", esc(c.who)) : c.host ? row("Address", esc(c.host)) : "",
        ...(c.tasks ? [row("Into your Tasks", "All assigned", { sub: "4 open" }), row("Teams", "Every team"), row("Ticking a task", "Closes the issue")] : []),
      ];
      const agents = [
        row("Reads", seg(c, "reads", "Reads"), { wide: true, note: apart(c, true) }),
        row("Changes", seg(c, "changes", "Changes"), { wide: true, note: apart(c, false) }),
        row("Tools", toolsOf(c).length, { to: { t: "tools", id } }),
        row("Workspaces", !c.out.length ? "All" : c.out.length === 1 ? `All but ${c.out[0]}` : `${S.workspaces.length - c.out.length} of ${S.workspaces.length}`, { to: { t: "workspaces", id } }),
        row("Machines", c.on.length ? c.on.join(", ") : "None", { to: { t: "machines", id } }),
        row("Log", c.n ? `${plural(c.n, "call")} today` : "No calls today", { to: { t: "log", id } }),
      ];
      return `${head(c.name, { mark: brand(c.k) })}<div class="modal-body conn-panel">${c.tasks ? `${rows(own)}<h3 class="conn-panel-h">Agents</h3>${rows(agents)}` : rows([...own, ...agents])}</div><footer class="modal-f"><button class="btn set-red" type="button" ${go({ t: "remove", id })}>Remove</button><span class="modal-note"></span><button class="btn" type="button" ${go({ t: "edit", id })}>Edit</button></footer>`;
    },
    tools: ({ id }) => {
      const c = conn(id);
      return `${head(`${c.name} tools`, { mark: brand(c.k), back: { t: "panel", id } })}<div class="modal-body conn-panel">${finder("find", S.find, "Find a tool")}<div id="found">${toolList(c)}</div></div>`;
    },
    workspaces: ({ id }) => `${head("Workspaces", { mark: brand(conn(id).k), back: { t: "panel", id } })}<div class="modal-body conn-panel">${rows(S.workspaces.map((w) => sw(w, !conn(id).out.includes(w), `data-ws="${w}"`)))}</div>`,
    machines: ({ id }) => `${head("Machines", { mark: brand(conn(id).k), back: { t: "panel", id } })}<div class="modal-body conn-panel">${rows(S.machines.map((m) => sw(m, conn(id).on.includes(m), `data-machine="${m}"`)))}</div>`,
    log: ({ id }) => {
      const list = LOG[id] || [];
      return `${head("Log", { mark: brand(conn(id).k), back: { t: "panel", id } })}<div class="modal-body conn-panel">${list.length ? `<ul class="set-rows mcp-log">${list.map(([tool, thread, at, how, bad]) => `<li><div class="set-line"><span class="set-what"><span class="set-name mono">${tool}</span><small><a href="#thread" data-view="thread">${esc(thread)}</a></small></span><span class="set-end"><span${bad ? ' class="cn-api-bad"' : ""}>${how}</span><time>${at}</time></span></div></li>`).join("")}</ul>` : '<p class="set-none">No calls yet.</p>'}</div>`;
    },
    edit: ({ id }) => {
      const c = conn(id);
      return head(`Edit ${c.name}`, { mark: brand(c.k), back: { t: "panel", id } }) + form("edit", sec(`${field("Name", "name", { value: c.name })}${c.host ? field("Token", "token", { type: "password", ph: "Paste a new token", req: false }) : ""}${/^(gmail|google|slack)/.test(c.k) ? field("Client ID", "id", { value: "481920-demo", req: false }) + field("Client secret", "secret", { type: "password", ph: "Paste a new secret", req: false }) : ""}`), `<button class="btn btn--dark" type="submit">Save</button>`);
    },
    remove: ({ id }) => {
      const c = conn(id);
      return head(`Remove ${c.name}?`, { mark: brand(c.k), back: { t: "panel", id } }) + form("remove", `<p class="modal-lede conn-lede">Agents can't use ${esc(c.name)}, and the log is deleted.${c.tasks ? " Tasks already here stay." : ""}</p>`, `<button class="btn btn--red" type="submit">Remove</button>`);
    },
  };
  const toolList = (c) => {
    const q = S.find.trim().toLowerCase();
    const part = (ro, title) => {
      const list = toolsOf(c).filter((t) => !!t[1] === ro && t[0].toLowerCase().includes(q));
      if (!list.length) return "";
      return `<h3 class="conn-panel-h">${title}</h3><ul class="set-rows mcp-tools">${list.map((t) => {
        const v = says(c, t), set = v !== (ro ? c.reads : c.changes);
        const name = t[2] ? `<button type="button" aria-expanded="${S.desc === t[0]}" data-desc="${t[0]}">${esc(t[0])}</button>` : esc(t[0]);
        return `<li><div class="set-line"><span class="set-what"><span class="set-name mono">${name}</span>${S.desc === t[0] ? `<small>${esc(t[2])}</small>` : ""}</span><span class="set-end"><select class="mcp-pick${set ? " is-set" : ""}" aria-label="${esc(t[0])}" data-tool="${esc(t[0])}">${["off", "on", "ask"].map((x) => `<option value="${x}"${x === v ? " selected" : ""}>${LABEL[x]}</option>`).join("")}</select></span></div></li>`;
      }).join("")}</ul>`;
    };
    return part(true, "Reads") + part(false, "Changes") || `<p class="set-none">No tool named “${esc(S.find.trim())}”.</p>`;
  };

  // ---------- a thread that asks first ----------
  const hue = 'style="--hue: #6a4fd1; --tint: #eeeafb;"';
  const av = (size = "", live = "") => `<span class="av ${size} av--pic" ${hue}><img alt="" src="${BIRD}">${live}</span>`;
  const says1 = (inner) => `<div class="cmt cmt-agent" ${hue}>${av("av--sm")}<div class="cmt-wide">${inner}</div></div>`;
  const args = `<dl class="mcp-args">${EMAIL.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
  const thread = () => {
    const g = conn("gmail"), me = g ? g.who : "demo@acme.com";
    const call = `<p class="ask-text"><code>send_message</code> as ${me}</p>${args}`;
    const steps = `<ol class="steps">${S.steps.map(([s, t, at]) => `<li><span><span class="sp-name mcp-sp">${MARKS[s.toLowerCase()]}${s}</span> <span class="sp-dir">${t}</span></span><time>${at}</time></li>`).join("")}</ol>`;
    const asked = `<div class="ask"><p class="ask-flag">${i("hand")}Wants to use Gmail<span class="muted">now</span></p>${call}<div class="ask-acts"><button class="btn btn--dark" type="button" data-answer="Allow">Allow</button><button class="btn" type="button" data-answer="Always allow">Always allow</button><button class="btn" type="button" data-answer="Deny">Deny</button><span class="muted">Always allow covers <code>send_message</code> for every agent</span></div></div>`;
    const answered = `<div class="cmt-bub cmt-ask"><b>Claude osprey <span class="via">wanted to use Gmail</span></b>${call}<div class="poll poll--pair mcp-three">${["Allow", "Always allow", "Deny"].map((l) => `<span class="poll-opt${S.ask === l ? " is-picked" : ""}"><b>${l}</b>${S.ask === l ? '<span class="pick">You picked this</span>' : ""}</span>`).join("")}</div></div>`;
    const after = S.ask === "Deny" ? "Not sent. What should the email say instead?" : "Sent to Maria: 40 seats from March 1, at the annual price you have now.";
    return `${top()}<div class="sess-shell thread-page"><main><p class="crumbs crumbs--thread"><a href="#thread">Claude @ orchard</a><span class="sep">/</span><a href="#thread">Threads</a><span class="sep">/</span><span>osprey</span></p><article class="card post post--full" ${hue}><header class="post-head">${av("", '<i class="on"></i>')}<div class="post-who"><div class="post-tools"><button type="button" class="read-toggle"><span>Mark unread</span></button><button class="icon-btn" type="button" aria-label="Copy link">${i("link")}</button></div><a href="#thread"><b>Claude osprey</b></a> <div class="post-meta"><a class="chip chip--machine" href="#thread">${i("laptop")}<span>orchard</span></a><a class="chip chip--ws" href="#thread">${i("repo")}<span>ledger</span></a><span>4m</span>${S.ask === "open" ? '<span class="chip chip--sun">Needs you</span>' : ""}</div></div></header><h1 class="post-title post-title--big">Answer Ledgerly on seats</h1><div class="post-text md"><p>Ledgerly asked how many seats the renewal needs from March.</p></div><div class="post-acts post-acts--opts"><button type="button">${i("pin")}Pin</button><button type="button">${i("stop")}Stop</button><button type="button">${i("eyeOff")}Hide</button><button type="button">${i("archive")}Archive</button></div>
      <div class="comments"><div class="cmt cmt-agent cmt-trail" ${hue}>${av("av--sm")}<div class="cmt-wide">${steps}</div></div>${S.ask === "open" ? `<div class="cmt cmt-agent cmt-open" ${hue}>${av("av--sm")}<div class="cmt-wide">${asked}</div></div>` : says1(answered) + says1(`<div class="cmt-bub"><b>Claude osprey</b><div class="md"><p>${after}</p></div></div>`)}</div>
      <div class="comments"><form class="cmt-form"><div class="cmt-in"><div class="text-box"><div class="mcp-reply" role="textbox" aria-label="Reply" contenteditable="true" data-ph="Reply"></div><div class="text-acts"><button class="icon-btn" type="button" aria-label="Attach files">${i("clip")}</button></div></div></div></form></div></article></main>
      <aside class="rail sess-side"><section class="card rail-card"><h3 class="rail-h">Thread details</h3><dl class="kv"><dt>Agent</dt><dd><b>Claude @ orchard</b></dd><dt>Project</dt><dd>ledger</dd><dt>Model</dt><dd>Opus 5.6</dd><dt>Mode</dt><dd>Auto</dd><dt>Machine</dt><dd>orchard</dd></dl></section></aside></div>`;
  };

  // The sign-in itself is the other company's page, so here's only a stand-in for it.
  const awayPage = () => `<main class="mk-away"><div><p>${esc(away.name)}'s own sign-in page</p><button type="button" data-away="yes">Allow</button><button type="button" data-away="no">Deny</button></div></main>`;

  // ---------- drawing ----------
  const modal = $("#modal"), note = $("#toast");
  function draw() {
    const at = view === "away" ? awayPage() : view === "thread" ? thread() : settings();
    $("#app").innerHTML = at;
    const m = S.modal;
    if (m && view === "settings") {
      const same = modal.dataset.at === JSON.stringify([m.t, m.id]), y = same ? $(".modal-body", modal)?.scrollTop : 0;
      modal.innerHTML = STEPS[m.t](m);
      modal.dataset.at = JSON.stringify([m.t, m.id]);
      if (!modal.open) modal.showModal();
      if (!same && matchMedia("(pointer: fine)").matches) $("input:not([type=checkbox])", modal)?.focus();
      $(".modal-body", modal).scrollTop = y || 0;
      modal.setAttribute("aria-label", $(".viewer-t", modal).textContent);
    } else if (modal.open) modal.close();
    // Over an open modal, which is in the top layer; drawing the modal again takes out what's in there.
    (modal.open ? modal : document.body).append(note);
    bar();
  }
  const toast = (t) => {
    note.textContent = t;
    note.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (note.hidden = true), 2600);
  };
  const open = (m) => {
    if (m?.t === "today") return toast("Same as today.");
    if (m?.t === "address") return check(m);
    if (m?.t !== "tools" || S.modal?.t !== "tools") S.find = "";
    if (m?.t === "add" && !["keys", "token"].includes(S.modal?.t)) S.q = "";
    S.modal = m;
    S.err = "";
    S.desc = null;
    draw();
  };
  const add = (k, name, extra = {}) => {
    const n = S.conns.filter((c) => c.k === k && k !== "address").length;
    const c = { id: `${k}-${Date.now()}`, k, name: n ? `${name} ${n + 1}` : name, who: extra.host || k === "excalidraw" ? "" : n ? "demo@example.com" : WHO[k] || "Demo", reads: "on", changes: "ask", set: {}, out: [], on: ["orchard"], n: 0, ...extra };
    const last = S.conns.map((x) => !x.today || x.k === "github").lastIndexOf(true);
    S.conns.splice(last + 1, 0, c);
    view = "settings";
    open({ t: "panel", id: c.id });
    toast(`${c.name} connected${c.who ? ` as ${c.who}` : ""}.`);
  };
  const leave = (what) => ((away = what), (view = "away"), draw());
  function check({ host, http }) {
    if (http) return (S.err = "Only https addresses work."), draw();
    const a = ADDRESSES[host] || { how: "sign", name: host };
    if (a.how === "web") return (S.err = `${host} is a web page, not an MCP server.`), draw();
    if (a.how === "token") return open({ t: "token", host });
    if (a.how === "none") return add("address", a.name, { host });
    leave({ k: "address", name: a.name, extra: { host } });
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-go],[data-close],[data-kind],[data-seg],[data-desc],[data-signin],[data-away],[data-answer],[data-view],[data-toast],[data-copy],[data-jump],a[href^='#']");
    if (e.target === modal) return open(null);
    if (!el) return;
    const d = el.dataset;
    if (el.matches("a[href^='#']")) e.preventDefault();
    if (d.jump) return jump(d.jump);
    if (d.go) return open(JSON.parse(d.go));
    if ("close" in d) return open(null);
    if (d.toast) return toast(d.toast);
    if ("copy" in d) return (el.lastChild.textContent = "Copied"), setTimeout(() => (el.lastChild.textContent = "Copy"), 1500);
    if (d.view) return (view = d.view), (S.modal = null), draw(), scrollTo(0, 0);
    if (d.kind) {
      const [k, name, how] = d.kind.split("|");
      return how === "today" ? toast("Same as today.") : how === "none" ? add(k, name) : how === "app" ? open({ t: "keys", k, name }) : leave({ k, name });
    }
    const c = S.modal?.id && conn(S.modal.id);
    if (d.seg) {
      const [what, v] = d.seg.split(":");
      c[what] = v;
      // A tool set to what its switch now says isn't set apart anymore.
      for (const t of toolsOf(c)) if (!!t[1] === (what === "reads") && c.set[t[0]] === v) delete c.set[t[0]];
      return draw();
    }
    if (d.desc) return (S.desc = S.desc === d.desc ? null : d.desc), draw();
    if (d.signin) return leave({ again: d.signin, name: conn(d.signin).name, back: S.modal });
    if (d.away) {
      const w = away;
      view = "settings";
      if (d.away === "no") return draw(), toast(`${w.name} isn't connected: you pressed Deny.`);
      if (!w.again) return add(w.k, w.name, w.extra);
      conn(w.again).gone = 0;
      return open(w.back), toast(`Signed in to ${w.name}.`);
    }
    if (d.answer) {
      S.ask = d.answer;
      if (d.answer !== "Deny") S.steps.push(["Gmail", "send_message", "10:08"]);
      if (d.answer === "Always allow" && conn("gmail")) conn("gmail").set.send_message = "on";
      return draw();
    }
  });
  document.addEventListener("input", (e) => {
    if (!["q", "find"].includes(e.target.name)) return;
    S[e.target.name] = e.target.value;
    S.err = "";
    $("#found").innerHTML = e.target.name === "q" ? found() : toolList(conn(S.modal.id));
  });
  document.addEventListener("change", (e) => {
    const d = e.target.dataset, c = S.modal?.id && conn(S.modal.id);
    const flip = (list, x, on) => (on ? [...list.filter((y) => y !== x), x] : list.filter((y) => y !== x));
    if (d.ws) c.out = flip(c.out, d.ws, !e.target.checked);
    if (d.machine) c.on = S.machines.filter((m) => (m === d.machine ? e.target.checked : c.on.includes(m)));
    if (d.tool) {
      const t = toolsOf(c).find(([n]) => n === d.tool);
      if (e.target.value === (t[1] ? c.reads : c.changes)) delete c.set[d.tool];
      else c.set[d.tool] = e.target.value;
      e.target.classList.toggle("is-set", !!c.set[d.tool]);
    }
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const at = e.target.dataset.form, m = S.modal;
    if (at === "keys") return leave({ k: m.k, name: m.name });
    if (at === "token") return add("address", ADDRESSES[m.host].name, { host: m.host });
    if (at === "edit") return (conn(m.id).name = e.target.elements.name.value.trim() || conn(m.id).name), open({ t: "panel", id: m.id }), toast(`${conn(m.id).name} saved.`);
    if (at === "remove") {
      const { name } = conn(m.id);
      S.conns = S.conns.filter((c) => c.id !== m.id);
      return open(null), toast(`${name} removed.`);
    }
  });
  modal.addEventListener("cancel", (e) => (e.preventDefault(), open(null)));

  // ---------- the mock's own bar ----------
  const JUMPS = [["list", "List"], ["add", "Add"], ["address", "Any address"], ["keys", "App keys"], ["gmail", "Gmail"], ["tools", "Tools"], ["linear", "Linear"], ["log", "Log"], ["thread", "Asks first"]];
  let on = "list";
  const nav = $(".mk");
  const bar = () => ((modal.open ? modal : document.body).append(nav), nav.innerHTML = `<div>${JUMPS.map(([k, l]) => `<button type="button" data-jump="${k}"${k === on ? ' aria-current="true"' : ""}>${l}</button>`).join("")}</div>`, nav.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" }));
  function jump(k) {
    on = k;
    view = k === "thread" ? "thread" : "settings";
    if (["gmail", "tools", "log"].includes(k) && !conn("gmail") || (k === "linear" && !conn("linear")) || (k === "thread" && S.ask !== "open")) S = START();
    const to = { add: { t: "add" }, address: { t: "add" }, keys: { t: "keys", k: "slack", name: "Slack" }, gmail: { t: "panel", id: "gmail" }, tools: { t: "tools", id: "gmail" }, linear: { t: "panel", id: "linear" }, log: { t: "log", id: "gmail" } }[k] || null;
    S.modal = null;
    open(to);
    if (k === "address") {
      S.q = "https://mcp.acme.dev/mcp";
      draw();
    }
    scrollTo(0, 0);
  }
  jump(JUMPS.some(([k]) => k === location.hash.slice(1)) ? location.hash.slice(1) : "list");
}
