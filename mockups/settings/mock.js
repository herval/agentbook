// The four versions of Settings, drawn from one state: #calm, #menu/<page>, #index and #board.
{
  const $ = (s, at = document) => at.querySelector(s);
  const i = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const S = {
    theme: "cutout", mode: "system", q: "", open: null, at: "", to: null,
    prefs: { archive: true, rename: true, terminals: true },
    machines: [{ id: "orchard", v: "0.5.0", st: "ok" }, { id: "laptop", v: "0.4.8", st: "behind", to: "0.5.0" }, { id: "tower", v: "0.5.0", st: "off", since: "Dec 16" }],
    phones: [{ id: "Pixel 9", used: "4m ago", notify: true }],
    passkeys: [{ id: "MacBook Touch ID", added: "Oct 12", trust: ["orchard", "laptop"] }],
    connectors: [{ id: "GitHub", k: "github", who: "@demo", at: "2m ago" }, { id: "Linear", k: "linear", who: "Acme", at: "2m ago" }, { id: "Datadog", k: "datadog", who: "us5", at: "14m ago" }],
    vault: [{ id: "FLY_API_TOKEN", hint: "fo1_••••7Qd0", used: "Dec 15" }, { id: "OPENAI_API_KEY", hint: "sk-••••a9F2", used: "12m ago" }, { id: "RESEND_API_KEY", hint: "re_••••x81c", used: "3h ago" }],
    posts: [{ id: "Nightly build", n: 41, used: "2h ago", muted: false }, { id: "Sentry watcher", n: 7, used: "Dec 14", muted: true }],
  };
  const PREFS = [["archive", "Archive merged threads"], ["rename", "Agents rename threads"], ["terminals", "Show terminal threads"]];
  const MODES = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
  const theme = (id = S.theme) => THEMES.find((t) => t.id === id);
  const route = () => {
    const [v, p] = location.hash.slice(1).split("/");
    if (v === "calm" || !["menu", "index", "board"].includes(v)) return { v: "calm", p: ["vault", "connectors"].includes(p) ? p : "" };
    return { v, p: ["general", "devices", "keys", "account"].includes(p) ? p : "general" };
  };

  // ---------- pieces all three share ----------
  const sw = (k, on, label) => `<label class="switch switch--flush st-sw"><input type="checkbox" role="switch" aria-label="${label}" data-pref="${k}"${on ? " checked" : ""}><span class="track" aria-hidden="true"></span></label>`;
  const seg = () => `<div class="theme-pick" role="group" aria-label="Color mode">${MODES.map(([k, l]) => `<button type="button" data-mode="${k}" aria-pressed="${S.mode === k}"${S.mode === k ? ' class="is-on"' : ""}>${l}</button>`).join("")}</div>`;
  const tiles = () => `<div class="st-tiles" role="group" aria-label="Theme">${THEMES.map((t) => `<button type="button" data-theme-id="${t.id}" aria-pressed="${t.id === S.theme}" aria-label="${t.name}" title="${t.name}" style="--t:${t.tile}"><img src="${t.art}" alt=""></button>`).join("")}</div>`;
  const add = (what, label = "Add") => `<button class="st-add" type="button" data-say="${what}" aria-label="${label} ${what.toLowerCase()}">${i("plus")}<span>${label}</span></button>`;
  const update = (m) => `<button class="st-up" type="button" data-update="${m.id}">Update to ${m.to}</button>`;
  const where = (m) => (m.st === "ok" ? "Up to date" : m.st === "busy" ? "Updating…" : m.st === "off" ? `Offline since ${m.since}` : "");
  const trusted = (k) => `${k.trust.length} of ${S.machines.length} machines`;
  const top = () => `<header class="top"><div class="top-left"><button class="menu-btn" type="button" aria-label="Menu">${i("menu")}</button><a class="wordmark" href="#${route().v}">agentbook</a><div class="search search--btn"><button class="search-trigger" type="button">${i("search")}<span class="search-label">Search</span><kbd>⌘K</kbd></button></div></div><div class="top-mid"></div><div class="top-right"><button class="round search-btn" type="button" aria-label="Search">${i("search")}</button><a class="me" href="#${route().v}" aria-label="Demo"><span class="av av--sm you">D</span></a></div></header>`;

  // ---------- Calm: today's page, with its header, its list and its cards in their order, and every card plain rows ----------
  const ADDS = { phones: "Phone", passkeys: "Passkey", postkeys: "Post key", vault: "Key", connectors: "Connector" };
  const SECTIONS = [["threads", "archive", "Threads"], ["app", "download", "App"], ["appearance", "status", "Appearance"], ["phones", "phone", "Phones"], ["passkeys", "key", "Passkeys"], ["postkeys", "spark", "Post keys"], ["vault", "lock", "Vault"], ["connectors", "plug", "Connectors"], ["updates", "sync", "Updates"], ["signout", "out", "Signing out"], ["delete", "x", "Delete account"]];
  const small = (label, attrs, cls = "") => `<button class="btn btn--sm${cls}" type="button" ${attrs}>${label}</button>`;
  // A line of a card: what's named at left, its state or its control at right. One that opens is pressed anywhere.
  const cl = (name, end, { icon = "", sub = "", note = "", open = "", mono = false, cls = "" } = {}) =>
    `<li class="${open ? "is-link " : ""}${cls}">${icon ? `<span class="cl-ico">${icon}</span>` : ""}<span class="cl-what"><span class="cl-name${mono ? " mono" : ""}">${open ? `<button type="button" data-sheet="${open}">${name}</button>` : name}</span>${sub ? `<span class="cl-sub">${sub}</span>` : ""}${note ? `<small>${note}</small>` : ""}</span><span class="cl-end">${end}${open ? i("next") : ""}</span></li>`;
  const CARDS = {
    threads: () => [["archive", "Archive merged threads"], ["terminals", "Hide terminal threads", 1], ["rename", "Agents rename threads"]].map(([k, l, not]) => cl(l, sw(k, not ? !S.prefs[k] : S.prefs[k], l).replace("data-pref", `${not ? 'data-not="1" ' : ""}data-pref`))),
    app: () => [cl("Desktop app", small("Install", 'data-say="Install"')), cl("Link", small("Copy", 'data-toast="Link copied."'), { sub: "<code>brick.example.ts.net</code>" })],
    appearance: () => [cl("Theme", tiles(), { cls: "cl-wide" }), cl("Color mode", seg())],
    phones: () => S.phones.map((p) => cl(p.id, `Used ${p.used}`, { open: `phone:${p.id}` })),
    passkeys: () => S.passkeys.map((k) => cl(k.id, trusted(k), { open: `passkey:${k.id}` })),
    postkeys: () => S.posts.map((p) => cl(p.id, p.muted ? "Muted" : `Used ${p.used}`, { sub: `${p.n} posts`, open: `post:${p.id}` })),
    vault: () => S.vault.map((k) => cl(k.id, `Used ${k.used}`, { mono: true, sub: `<code>${k.hint}</code>`, open: `vault:${k.id}` })),
    connectors: () => S.connectors.map((c) => cl(c.id, `Synced ${c.at}`, { icon: BRANDS[c.k], sub: c.who, open: `connector:${c.id}` })),
    updates: () => S.machines.map((m) => cl(m.id, m.st === "behind" ? update(m) : where(m), { sub: `<code>${m.v}</code>` })),
    signout: () => [cl("This browser", small("Sign out", 'data-toast="Signed out."')), cl("Everywhere else", small("Sign out", 'data-toast="Signed out everywhere else."'))],
    delete: () => [cl("This machine", small("Copy", 'data-toast="Command copied."'), { sub: "<code>agentbook logout</code>", note: "Deletes everything agentbook keeps on orchard." }), cl("Account", small("Delete", 'data-say="The account page"', " st-red"), { note: "Also removes 3 machines." })],
  };
  const COUNTS = { passkeys: () => S.passkeys.length, vault: () => S.vault.length, connectors: () => S.connectors.length };
  const calm = (p) => {
    const card = (k) => `<div><section class="card box set cl" id="set-${k}"><h3>${SECTIONS.find(([x]) => x === k)[2]}${ADDS[k] ? add(ADDS[k]) : k === "updates" ? `<button class="st-add" type="button" data-toast="Checked 2 machines. tower is offline.">${i("sync")}<span>Check now</span></button>` : ""}</h3><ul>${CARDS[k]().join("")}</ul></section></div>`;
    const tabs = [["About"], ["Threads", 34], ["Workspaces", 2], ["Agents", 5], ["Routines", 2, 1], ["Machines", 3], ["Contacts", 1, 1]];
    const at = p || S.at;
    return `<section class="profile-top person-top"><div class="profile-in"><div class="prof-head"><span class="av av--hero you">D</span><div class="prof-name"><h1>Demo</h1><p class="handle"><span>@demo</span><span>Joined Dec 18, 2026</span></p><div class="prof-now"><span class="chip chip--live"><i class="pulse"></i>4 threads running</span><span class="chip chip--sun">8 need you</span><span class="chip">20 idle</span></div></div><div class="prof-acts"><button class="btn btn--line" type="button" data-say="Edit profile">${i("pencil")}Edit profile</button></div></div><nav class="tabs" aria-label="Profile">${tabs.map(([l, n, b]) => `<button type="button" data-say="${l}">${l}${n ? `<span class="n${b ? " badge" : ""}">${n}</span>` : ""}</button>`).join("")}<a class="tab-end is-on" href="#calm" aria-current="page">${i("gear")}Settings</a></nav></div></section>
    <div class="prof-body person-top prof-body--connectors"><div class="prof-col"><div><nav class="card set-nav" aria-label="Settings">${SECTIONS.map(([k, ic, l]) => `<a href="#calm${["vault", "connectors"].includes(k) ? `/${k}` : ""}" data-jump="${k}"${at === k ? ' class="is-on"' : ""}>${i(ic)}${l}${k === "updates" && needs() ? '<i class="st-dot" role="img" aria-label="Update ready"></i>' : COUNTS[k] ? `<span class="n">${COUNTS[k]()}</span>` : ""}</a>`).join("")}</nav></div></div><div class="prof-col">${(p ? [p] : SECTIONS.map(([k]) => k).filter((k) => k !== "vault" && k !== "connectors")).map(card).join("")}</div></div>`;
  };
  // The section you're at, in view where the list is a strip (a phone).
  const inView = () => {
    const nav = $(".set-nav"), a = nav && $(".is-on", nav);
    if (a) nav.scrollLeft += a.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - a.offsetWidth) / 2;
  };
  // To a card from the list, also from Vault's or Connectors' own page.
  const jump = (k) => {
    S.at = k;
    const go = () => $(`#set-${k}`).scrollIntoView({ block: "start" });
    if (route().p) return (S.to = go), (location.hash = "calm");
    for (const a of document.querySelectorAll(".set-nav a")) a.classList.toggle("is-on", a.dataset.jump === k);
    inView();
    go();
  };

  // ---------- Menu: four words, a quiet page each ----------
  const row = (name, { icon = "", mono = false, sub = "", end = "", open = "" } = {}) =>
    `<li${open ? ' class="is-link"' : ""}>${icon ? `<span class="mn-ico">${icon}</span>` : ""}<span class="mn-name${mono ? " mono" : ""}">${open ? `<button type="button" data-sheet="${open}">${name}</button>` : name}</span>${sub ? `<span class="mn-sub">${sub}</span>` : ""}<span class="mn-end">${end}</span></li>`;
  const block = (h, rows, act = "") => `<section class="mn-sec"><header><h2>${h}</h2>${act}</header><ul>${rows.join("")}</ul></section>`;
  const PAGES = {
    general: () => [
      block("Appearance", [row("Theme", { sub: "", end: tiles() }), row("Color mode", { end: seg() })]),
      block("Threads", PREFS.map(([k, l]) => row(l, { end: sw(k, S.prefs[k], l) }))),
      block("App", [row("Desktop app", { end: `<button class="btn btn--sm" type="button" data-say="Install">Install</button>` }), row("Link", { sub: `<code>brick.example.ts.net</code>`, end: `<button class="btn btn--sm" type="button" data-toast="Link copied.">Copy</button>` })]),
    ],
    devices: () => [
      block("Machines", S.machines.map((m) => row(m.id, { icon: i("laptop"), sub: `<code>${m.v}</code>`, end: m.st === "behind" ? update(m) : `<span class="mn-val">${where(m)}</span>`, open: `machine:${m.id}` })), add("Machine")),
      block("Phones", S.phones.map((p) => row(p.id, { icon: i("phone"), end: `<span class="mn-val">Used ${p.used}</span>`, open: `phone:${p.id}` })), add("Phone")),
      block("Passkeys", S.passkeys.map((k) => row(k.id, { icon: i("key"), end: `<span class="mn-val">${trusted(k)}</span>`, open: `passkey:${k.id}` })), add("Passkey")),
    ],
    keys: () => [
      block("Connectors", S.connectors.map((c) => row(c.id, { icon: BRANDS[c.k], sub: c.who, end: `<span class="mn-val">Synced ${c.at}</span>`, open: `connector:${c.id}` })), add("Connector")),
      block("Vault", S.vault.map((k) => row(k.id, { mono: true, sub: `<code>${k.hint}</code>`, end: `<span class="mn-val">Used ${k.used}</span>`, open: `vault:${k.id}` })), add("Key")),
      block("Post keys", S.posts.map((p) => row(p.id, { sub: `${p.n} posts`, end: `<span class="mn-val">${p.muted ? "Muted" : `Used ${p.used}`}</span>`, open: `post:${p.id}` })), add("Post key")),
    ],
    account: () => [
      block("Profile", [row("Demo", { icon: `<span class="av av--sm you">D</span>`, sub: "@demo", end: `<button class="btn btn--sm" type="button" data-say="Edit profile">Edit</button>` })]),
      block("Signed in", [row("This browser", { end: `<button class="btn btn--sm" type="button" data-toast="Signed out.">Sign out</button>` }), row("Everywhere else", { end: `<button class="btn btn--sm" type="button" data-toast="Signed out everywhere else.">Sign out</button>` })]),
      block("Data", [row("What agentbook keeps", { end: `<button class="btn btn--sm" type="button" data-say="Privacy">Open</button>` }), row("Account", { end: `<button class="btn btn--sm st-red" type="button" data-sheet="delete:">Delete</button>` })]),
    ],
  };
  const needs = () => S.machines.some((m) => m.st === "behind");
  const menu = (p) => `<main class="mn"><nav class="mn-nav" aria-label="Settings">${["general", "devices", "keys", "account"].map((k) => `<a href="#menu/${k}"${k === p ? ' aria-current="page"' : ""}>${k[0].toUpperCase() + k.slice(1)}${k === "devices" && needs() ? '<i class="st-dot" role="img" aria-label="Update ready"></i>' : ""}</a>`).join("")}</nav><div class="mn-page">${PAGES[p]().join("")}</div></main>`;

  // ---------- Index: every setting on one screen, its value at the end of its line ----------
  const line = (key, name, value, { mono = false, off = false, fact = false, body = "", act = "" } = {}) => {
    const open = S.open === key;
    const attrs = act || (body ? `data-open="${key}" aria-expanded="${open}"` : "");
    return `<li class="ix-li${open ? " is-open" : ""}" data-words="${`${name} ${value.replace(/<[^>]+>/g, " ")}`.toLowerCase()}"><${attrs ? `button type="button" ${attrs}` : "div"} class="ix-line"><span class="ix-name${mono ? " mono" : ""}">${name}</span><i aria-hidden="true"></i><span class="ix-val${off ? " is-off" : fact ? " is-fact" : ""}">${value}</span></${attrs ? "button" : "div"}>${open ? `<div class="ix-body">${body}</div>` : ""}</li>`;
  };
  const group = (h, lines, act = "") => `<section class="ix-g" data-g="${h}"><header><h2>${h}</h2>${act}</header><ul>${lines.join("")}</ul></section>`;
  const acts = (...b) => `<div class="ix-acts">${b.map(([l, say, red]) => `<button class="btn btn--sm${red ? " st-red" : ""}" type="button" data-toast="${say}">${l}</button>`).join("")}</div>`;
  const index = () => {
    const left = [
      group("Appearance", [line("theme", "Theme", theme().name, { body: tiles() }), line("mode", "Color mode", MODES.find(([k]) => k === S.mode)[1], { body: seg() })]),
      group("Threads", PREFS.map(([k, l]) => line(k, l, S.prefs[k] ? "On" : "Off", { off: !S.prefs[k], act: `role="switch" aria-checked="${S.prefs[k]}" data-flip="${k}"` }))),
      group("Post keys", S.posts.map((p) => line(`post ${p.id}`, p.id, p.muted ? "Muted" : `${p.n} posts`, { off: p.muted, fact: true, body: acts([p.muted ? "Unmute" : "Mute", `${p.id} ${p.muted ? "shows on your feed again" : "muted"}.`], ["Remove", `${p.id} removed.`, 1]) })), add("Post key")),
      group("Account", [line("app", "Desktop app", "Install", { act: 'data-say="Install"' }), line("signout", "This browser", "Sign out", { act: 'data-toast="Signed out."' }), line("everywhere", "Other browsers", "Sign out", { act: 'data-toast="Signed out everywhere else."' }), line("delete", "Account", "Delete", { act: 'data-sheet="delete:"' })]),
    ];
    const right = [
      group("Machines", S.machines.map((m) => line(`machine ${m.id}`, m.id, m.st === "behind" ? `<mark>Update to ${m.to}</mark>` : m.st === "ok" ? m.v : where(m), { off: m.st === "off", fact: m.st !== "behind", ...(m.st === "behind" ? { act: `data-update="${m.id}"` } : { body: acts(["Check for updates", `${m.id} is up to date.`], ["Remove", `${m.id} removed.`, 1]) }) })), add("Machine")),
      group("Phones", S.phones.map((p) => line(`phone ${p.id}`, p.id, `Used ${p.used}`, { fact: true, body: acts(["Remove", `${p.id} removed.`, 1]) })), add("Phone")),
      group("Passkeys", S.passkeys.map((k) => line(`passkey ${k.id}`, k.id, trusted(k), { fact: true, body: `<ul class="ix-in">${S.machines.map((m) => `<li><span>${m.id}</span><span${k.trust.includes(m.id) ? "" : ' class="is-off"'}>${k.trust.includes(m.id) ? "Trusted" : "Waiting, offline"}</span></li>`).join("")}</ul>${acts(["Rename", "Passkey renamed."], ["Remove", "Passkey removed.", 1])}` })), add("Passkey")),
      group("Connectors", S.connectors.map((c) => line(`connector ${c.id}`, c.id, c.who, { fact: true, body: acts(["Sync now", `${c.id} synced.`], ["Disconnect", `${c.id} disconnected.`, 1]) })), add("Connector")),
      group("Vault", S.vault.map((k) => line(`vault ${k.id}`, k.id, `Used ${k.used}`, { mono: true, fact: true, body: `<p class="mono ix-hint">${k.hint}</p>${acts(["Replace", `${k.id} replaced.`], ["Remove", `${k.id} removed.`, 1])}` })), add("Key")),
    ];
    return `<main class="ix"><header class="ix-h"><h1>Settings</h1><label class="ix-find">${i("search")}<input type="search" placeholder="Find a setting" aria-label="Find a setting" value="${S.q.replace(/"/g, "&quot;")}"></label></header><div class="ix-cols"><div>${left.join("")}</div><div>${right.join("")}</div></div></main>`;
  };

  // ---------- Board: what you own, drawn ----------
  const SCREEN = (m) => `<svg class="bd-art" viewBox="0 0 132 92" aria-hidden="true"><rect class="s" x="17" y="12" width="98" height="70" rx="6"/><path class="s" d="M3 82h126v3c0 3.5-2 6-5.5 6h-115c-3.5 0-5.5-2.5-5.5-6z"/><text x="66" y="52">${m.v}</text></svg>`;
  const PHONE = `<svg class="bd-art" viewBox="0 0 60 92" aria-hidden="true"><rect class="s" x="9" y="5" width="43" height="86" rx="8"/><path class="b" d="M25.5 12h10"/></svg>`;
  const KEY = `<svg class="bd-art" viewBox="0 0 76 92" aria-hidden="true"><circle class="s" cx="38" cy="31" r="22"/><circle class="b" cx="38" cy="24" r="5"/><path class="b" d="M32 52v33l6 6 6-6v-6l-4-4 4-4v-6l-3-3 3-3v-7"/></svg>`;
  const thing = (art, name, state, cls, sheet) => `<li class="${cls}"><button type="button" data-sheet="${sheet}">${art}<b>${name}</b></button>${state}</li>`;
  const board = () => {
    const t = theme();
    return `<main class="bd">
      <section class="bd-t bd-theme" style="--t:${t.tile};--ti:${t.ink}"><img class="bd-hero" src="${t.art}" alt=""><h2>${t.name}</h2>${seg()}${tiles()}</section>
      <section class="bd-t bd-threads"><h2>Threads</h2><ul>${PREFS.map(([k, l]) => `<li><span>${l}</span>${sw(k, S.prefs[k], l)}</li>`).join("")}</ul></section>
      <section class="bd-t bd-posts"><header><h2>Post keys</h2>${add("Post key")}</header><ul>${S.posts.map((p) => `<li><button type="button" data-sheet="post:${p.id}">${p.id}</button><span>${p.muted ? "Muted" : `${p.n} posts`}</span></li>`).join("")}</ul></section>
      <section class="bd-t bd-shelf"><header><h2>Devices</h2>${add("Device")}</header><ul>${[
        ...S.machines.map((m) => thing(SCREEN(m), m.id, m.st === "behind" ? update(m) : `<span>${where(m)}</span>`, `is-${m.st}`, `machine:${m.id}`)),
        ...S.phones.map((p) => thing(PHONE, p.id, `<span>Used ${p.used}</span>`, "", `phone:${p.id}`)),
        ...S.passkeys.map((k) => thing(KEY, k.id, `<span>${trusted(k)}</span>`, "", `passkey:${k.id}`)),
      ].join("")}</ul></section>
      <section class="bd-t bd-conn"><header><h2>Connectors</h2>${add("Connector")}</header><ul>${S.connectors.map((c) => `<li><button type="button" data-sheet="connector:${c.id}"><span class="cn-brand cn-brand--${c.k}">${BRANDS[c.k]}</span><b>${c.id}</b><span>${c.who}</span></button></li>`).join("")}</ul></section>
      <section class="bd-t bd-vault"><header><h2>Vault</h2>${add("Key")}</header><ul>${S.vault.map((k) => `<li><button type="button" data-sheet="vault:${k.id}" class="mono">${k.id}</button><span>${k.used}</span></li>`).join("")}</ul></section>
      <footer class="bd-foot"><span class="av av--sm you">D</span><b>Demo</b><span class="bd-at">@demo</span><button type="button" data-say="Install">Install app</button><button type="button" data-toast="Signed out everywhere else.">Sign out everywhere else</button><button type="button" data-toast="Signed out.">Sign out</button><button class="is-red" type="button" data-sheet="delete:">Delete account</button></footer>
    </main>`;
  };

  // ---------- one thing's own sheet (Menu and Board) ----------
  const fact = (k, v) => `<li><span>${k}</span><span>${v}</span></li>`;
  const SHEET = {
    machine: (id) => { const m = S.machines.find((x) => x.id === id); return [id, [fact("Version", `<code>${m.v}</code>`), fact("Status", m.st === "behind" ? `${m.to} is out` : where(m))], m.st === "behind" ? update(m) : `<button class="btn" type="button" data-toast="${id} is up to date."${m.st === "off" ? " disabled" : ""}>Check for updates</button>`, "Remove"]; },
    phone: (id) => { const p = S.phones.find((x) => x.id === id); return [id, [fact("Used", p.used), fact("Notifications", "On")], "", "Remove"]; },
    passkey: (id) => { const k = S.passkeys.find((x) => x.id === id); return [id, [fact("Added", k.added), ...S.machines.map((m) => fact(m.id, k.trust.includes(m.id) ? "Trusted" : "Waiting, offline"))], `<button class="btn" type="button" data-toast="Passkey renamed.">Rename</button>`, "Remove"]; },
    connector: (id) => { const c = S.connectors.find((x) => x.id === id); return [id, [fact("Account", c.who), fact("Synced", c.at)], `<button class="btn" type="button" data-toast="${id} synced.">Sync now</button>`, "Disconnect"]; },
    vault: (id) => { const k = S.vault.find((x) => x.id === id); return [`<code>${id}</code>`, [fact("Value", `<code>${k.hint}</code>`), fact("Used", k.used)], `<button class="btn" type="button" data-toast="${id} replaced.">Replace</button>`, "Remove"]; },
    post: (id) => { const p = S.posts.find((x) => x.id === id); return [id, [fact("Posts", p.n), fact("Used", p.used), fact("Muted", `<label class="switch switch--flush st-sw"><input type="checkbox" role="switch" aria-label="Muted" data-mute="${id}"${p.muted ? " checked" : ""}><span class="track" aria-hidden="true"></span></label>`)], "", "Remove"]; },
    delete: () => ["Delete account", [], "", "Delete", "Deletes @demo and takes 3 machines off the account. No undo."],
  };
  const sheet = $("#sheet");
  const openSheet = (at) => {
    const [kind, ...id] = at.split(":");
    const [title, facts, act, gone, warn] = SHEET[kind](id.join(":"));
    sheet.innerHTML = `<header><h2>${title}</h2><button class="icon-btn" type="button" data-close aria-label="Close">${i("x")}</button></header>${warn ? `<p>${warn}</p>` : `<ul>${facts.join("")}</ul>`}<footer>${act}<button class="btn ${warn ? "btn--red" : "st-red"}" type="button" data-toast="${warn ? "Account deleted." : `${gone}d.`.replace("Disconnectd", "Disconnected")}">${gone}</button></footer>`;
    if (!sheet.open) sheet.showModal();
  };

  // ---------- drawing, and what's pressed ----------
  let timer;
  const toast = (text) => {
    const el = $("#toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (el.hidden = true), 2200);
  };
  // What Find leaves: a group by its name, whole, or the lines that say the word.
  const find = () => {
    const q = S.q.toLowerCase();
    for (const g of document.querySelectorAll(".ix-g")) {
      const all = g.dataset.g.toLowerCase().includes(q);
      const lines = [...g.querySelectorAll(".ix-li")].filter((li) => (li.classList.toggle("is-out", !all && !li.dataset.words.includes(q)), !li.classList.contains("is-out")));
      g.classList.toggle("is-out", !all && !lines.length);
    }
  };
  const paint = () => {
    const root = document.documentElement;
    const t = theme();
    if (t.form) (root.dataset.edition = t.id), (root.dataset.form = t.form);
    else delete root.dataset.edition, delete root.dataset.form;
    const { v, p } = route();
    const focus = document.activeElement?.closest?.("[data-mode],[data-theme-id],[data-pref],[data-flip],[data-open],.ix-find input");
    const key = focus && (focus.matches(".ix-find input") ? ".ix-find input" : [...focus.attributes].filter((a) => /^data-(mode|theme-id|pref|flip|open)$/.test(a.name)).map((a) => `[${a.name}="${a.value}"]`)[0]);
    $("#app").innerHTML = top() + { calm: () => calm(p), menu: () => menu(p), index, board }[v]();
    const strip = $(".person-top .tabs");
    if (strip) strip.scrollLeft = strip.scrollWidth;
    inView();
    $(".mk").innerHTML = [["calm", "Calm"], ["menu", "Menu"], ["index", "Index"], ["board", "Board"]].map(([k, l]) => `<a href="#${k}"${k === v ? ' aria-current="page"' : ""}>${l}</a>`).join("");
    find();
    if (key) { const el = $(key); el?.focus({ preventScroll: true }); if (el?.type === "search") el.setSelectionRange(S.q.length, S.q.length); }
  };
  let host; // the light or dark agentbook's frame asked for, which System goes back to
  const setMode = (m) => {
    const root = document.documentElement;
    if (S.mode === "system") host = root.dataset.theme;
    S.mode = m;
    const want = m === "system" ? host : m;
    if (want) root.dataset.theme = want;
    else delete root.dataset.theme;
  };
  document.addEventListener("click", (e) => {
    if (e.target === sheet) return sheet.close();
    const b = e.target.closest("button,a");
    if (!b) return;
    const d = b.dataset;
    if (d.jump && !["vault", "connectors"].includes(d.jump)) return e.preventDefault(), jump(d.jump);
    if (d.close !== undefined) return sheet.close();
    if (d.sheet !== undefined) return openSheet(d.sheet);
    if (d.themeId) return (S.theme = d.themeId), paint();
    if (d.mode) return setMode(d.mode), paint();
    if (d.flip) return (S.prefs[d.flip] = !S.prefs[d.flip]), paint();
    if (d.open) return (S.open = S.open === d.open ? null : d.open), paint();
    if (d.update) {
      const m = S.machines.find((x) => x.id === d.update);
      m.st = "busy";
      sheet.close();
      paint();
      return void setTimeout(() => ((m.st = "ok"), (m.v = m.to), paint(), toast(`${m.id} updated to ${m.v}.`)), 1600);
    }
    if (d.toast) return sheet.close(), toast(d.toast);
    if (d.say) toast(`${d.say}: not in this mock.`);
  });
  document.addEventListener("change", (e) => {
    const { pref, mute, not } = e.target.dataset;
    if (pref) S.prefs[pref] = e.target.checked !== !!not;
    if (mute) (S.posts.find((p) => p.id === mute).muted = e.target.checked), paint();
  });
  document.addEventListener("input", (e) => e.target.matches(".ix-find input") && ((S.q = e.target.value.trim()), find()));
  addEventListener("hashchange", () => (paint(), scrollTo(0, 0), S.to?.(), (S.to = null)));
  paint();
}
