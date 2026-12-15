// The Connectors revamp, clickable: Add machine with its Cloud Sandbox, Connectors as one list, and every add and
// edit in a modal. The people, repos and accounts are made up; nothing here is saved or sent.
const S = { view: "machines", sbx: { exe: true, boat: true }, modal: "machine", menu: null, cat: "all" };
const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
const brand = (k, sm) => `<span class="cn-brand cn-brand--${k}${sm ? " cn-brand--sm" : ""}">${BRANDS[k]}</span>`;
const pill = (tone, t) => `<span class="cn-st cn-st--${tone}"><i class="cn-dot cn-dot--${tone}"></i>${t}</span>`;
const tag = (cat) => `<span class="cn-tag${cat === "Tasks" ? "" : ` cn-tag--${cat.toLowerCase()}`}">${cat}</span>`;
const fact = (k, v, w) => `<div class="cn-kv-item${w ? " w2" : ""}"><span class="cn-kv-k">${k}</span><span class="cn-kv-v">${v}</span></div>`;

const KINDS = {
  openai: ["OpenAI", "APIs", "Images, speech, transcription, embeddings, text and decisions for your agents, with your key."],
  gemini: ["Gemini", "APIs", "Images, Veo video, speech, embeddings, text and decisions for your agents, with your key."],
  jev: ["Jev", "APIs", "TypeSafe's decision model: yes/no, choice and score answers with probabilities."],
  linear: ["Linear", "Tasks", "Assigned issues in your Tasks, synced bidirectionally on tick."],
  github: ["GitHub", "Tasks", "Assigned issues, PR review requests, and workspace pull requests."],
  datadog: ["Datadog", "Data", "Read-only metrics, APM spans, monitors and events for dashboards."],
  exe: ["exe.dev", "Cloud", "Make VMs that install agentbook and join your account; resume paused ones."],
  boat: ["boat", "Cloud", "Wake cloud sandboxes on demand and manage starter images."],
};
const REPOS = [["agentbook", "oscar/agentbook"], ["platform", "acme-ai/platform"], ["pixel-arena", "oscar/pixel-arena"], ["studio", "oscar/studio"], ["shop", "oscar/shop"], ["shop-site", "oscar/shop-site"], ["notes", "oscar/notes"], ["infra", "acme-ai/infra"], ["mobile", "acme-ai/mobile"], ["docs", "acme-ai/docs"], ["bench", "oscar/bench"], ["dotfiles", "oscar/dotfiles"], ["labs", "acme-ai/labs"]];

/* ---------- Connectors ---------- */
const CARDS = {
  github: { sub: "Oscar (@oscar) · GitHub App on oscar and Acme-AI", st: ["ok", "Synced just now"], sync: "Sync now", menu: [["external", "Add repos on GitHub"], ["external", "Sign in again"]], facts: [["Syncing to Tasks", "<b>1 open</b> · Issues, PR reviews"], ["Workspaces", `<button class="link-btn" data-open="edit:github">13 of 13 on</button>`], ["Destination", "Matching workspace · Any agent"], ["On tick", "Closes issue in GitHub"]] },
  linear: { sub: "oscar@acme.example, in Acme", st: ["ok", "Synced just now"], sync: "Sync now", menu: [["external", "Sign in again"]], facts: [["Syncing to Tasks", "<b>5 open</b> · Todo, In Progress"], ["Teams", "Every team"], ["Destination", "Tasks · Any agent"], ["On tick", "Closes issue in Linear"]] },
  datadog: { sub: "us5.datadoghq.com · Oscar, in Acme", st: ["ok", "Connected"], sync: "Check keys", menu: [], facts: [["Key scope", "Unscoped · oscar laptop"], ["Permissions", "agentbook only reads"], ["Dashboards (2)", `<a href="#">Hello world</a>, <a href="#">Success rate: main services</a>`, 1]], alert: `Application key "oscar laptop" has no scopes; a read-only key is safer.` },
  exe: { sub: "oscar@acme.example", st: ["ok", "Connected"], sync: "Check key", cloud: 1, menu: [], facts: [["Wakes machines", `None yet · link <a href="#">tower</a>`, 1]] },
  boat: { sub: "oscar@acme.example · personal wallet", st: ["ok", "Connected"], sync: "Check key", cloud: 1, menu: [], facts: [["Wakes machines", `None yet · link <a href="#">tower</a>`], ["Defaults", "default · 5m idle / 2h max"], ["Images", `None yet (uses Basic) · <button class="link-btn" data-open="image">New image</button>`, 1]] },
};
const connected = () => ["github", "linear", "datadog", "exe", "boat"].filter((k) => S.sbx[k] !== false);

function card(k) {
  const c = CARDS[k];
  const [name, cat] = KINDS[k];
  const menu = S.menu === k ? `<div class="fb-menu cn-more-menu">${c.menu.map(([i, t]) => `<button class="fb-row" data-toast="${t}">${I(i)}${t}</button>`).join("")}<button class="fb-row fb-row--warn" data-open="remove:${k}">${I("x")}Remove</button></div>` : "";
  return `<article class="card cl-card"><div class="cl-head">${brand(k)}<div class="cl-title"><div class="cl-title-row"><b>${name}</b>${tag(cat)}</div><span class="cl-sub">${c.sub}</span></div><div class="cl-acts">${pill(...c.st)}<button class="cl-ib" title="${c.sync}" aria-label="${c.sync}" data-toast="${c.sync}: done">${I("sync")}</button>${c.cloud ? `<button class="btn btn--dark" data-open="new:${k}">${I("plus")}New machine</button>` : ""}<button class="btn" data-open="edit:${k}">${I("pencil")}Edit</button><span class="cl-more"><button class="cl-ib" aria-label="More actions for ${name}" aria-expanded="${S.menu === k}" data-menu="${k}">${I("dots")}</button>${menu}</span></div></div><div class="cl-facts">${c.facts.map((f) => fact(...f)).join("")}</div>${c.alert ? `<div class="cn-alerts"><div class="cn-alert">${I("alert")}<span>${c.alert}</span></div></div>` : ""}</article>`;
}

const NAV = [["archive", "Threads"], ["phone", "App"], ["status", "Appearance"], ["key", "Passkeys", 1], ["spark", "Post keys"], ["lock", "Vault", 3], ["plug", "Connectors", 5], ["sync", "Updates"], ["out", "Signing out"], ["x", "Delete account"]];
function connectors() {
  const on = connected();
  const cats = [["all", "All"], ["Tasks", "Tasks & code"], ["Data", "Data"], ["Cloud", "Cloud"]].map(([k, t]) => [k, t, k === "all" ? on.length : on.filter((c) => KINDS[c][1] === k).length]).filter((c) => c[2]);
  const shown = on.filter((k) => S.cat === "all" || KINDS[k][1] === S.cat);
  const rest = Object.keys(KINDS).sort((a, b) => on.includes(a) - on.includes(b));
  return `<div class="prof-body prof-body--connectors"><div class="prof-col"><div><nav class="card set-nav">${NAV.map(([i, t, n]) => `<a href="#" class="${t === "Connectors" ? "is-on" : ""}">${I(i)}${t}${n ? `<span class="n">${t === "Connectors" ? on.length : n}</span>` : ""}</a>`).join("")}</nav></div></div><div class="prof-col"><div class="cn-panel">
  <div class="cn-head"><h2 class="page-h">Connectors</h2><span class="page-sub">${on.length} connected</span><span class="cn-priv">${I("lock")}Private to you · keys encrypted on server</span></div>
  <div class="cn-bar"><div class="cn-pills">${cats.map(([k, t, n]) => `<button class="${S.cat === k ? "is-on" : ""}" data-cat="${k}">${t} <span class="n">${n}</span></button>`).join("")}</div></div>
  <div class="cl-list">${shown.map(card).join("")}</div>
  <div class="cn-cat-head"><h3>Available connectors</h3><span>Add another account or workspace</span></div>
  <section class="card cl-avail">${rest.map((k) => `<div class="cl-av">${brand(k, 1)}<div class="cl-av-t"><b>${KINDS[k][0]}</b>${tag(KINDS[k][1])}<small>${KINDS[k][2]}</small></div>${on.includes(k) ? `<button class="btn" data-open="connect:${k}">+ Another</button>` : `<button class="btn btn--dark" data-open="connect:${k}">Connect</button>`}</div>`).join("")}</section>
  </div></div></div>`;
}

/* ---------- Machines ---------- */
function machines() {
  const m = (name, st, off, a) => `<section class="card mk-card"><div class="cl-head"><span class="mc-ico">${I("laptop")}</span><div class="mc-name"><b>${name}</b><div class="mc-state"><i class="mc-dot${off ? " mc-dot--off" : ""}"></i>${st}</div></div></div><div class="mk-stats">${a.map(([n, t]) => `<span><b>${n}</b>${t}</span>`).join("")}</div></section>`;
  return `<div class="mk-mach"><div class="machine-agents"><div class="machine-page-head"><div><h2>Machines</h2><p class="muted">2 machines, 2 online</p></div><div class="row-acts"><button class="btn btn--dark" data-open="machine">${I("plus")}Add machine</button></div></div><div class="mc-grid">${m("orchard", "Online · This machine", 0, [[21, "agents"], [19, "workspaces"], ["1,697", "threads it ran"]])}${m("tower", "Online", 0, [[3, "agents"], [6, "workspaces"], [137, "threads it ran"]])}</div></div></div>`;
}

/* ---------- modals ---------- */
const X = `<button class="icon-btn" data-close aria-label="Close">${I("x")}</button>`;
const back = (to) => `<button class="icon-btn modal-back" data-open="${to}" aria-label="Back">${I("back")}</button>`;
const field = (label, hint, input) => `<label class="field"><span>${label}${hint ? ` <small>${hint}</small>` : ""}</span>${input}</label>`;
const text = (ph, v = "") => `<input placeholder="${ph}" value="${v}" autocomplete="off" spellcheck="false">`;
const secret = (ph = "") => `<input type="password" placeholder="${ph}" autocomplete="off">`;
const sel = (o) => `<select>${o.map((x) => `<option>${x}</option>`).join("")}</select>`;
const checks = (legend, o) => `<fieldset class="field conn-states"><legend>${legend}</legend><div class="conn-checks">${o.map(([t, on]) => `<label><input type="checkbox"${on ? " checked" : ""}>${t}</label>`).join("")}</div></fieldset>`;
const toggle = (b, s) => `<label class="switch switch--flush"><input type="checkbox" checked><span class="track"></span><span><b>${b}</b><small>${s}</small></span></label>`;
const dest = (w) => `<div class="two">${field("Their tasks are in", "", sel([w, "agentbook", "platform"]))}${field("For", "", sel(["Any agent", "Claude orchard", "Codex orchard"]))}</div>`;
const EXE_CMD = "ssh exe.dev ssh-key generate-api-key --label=agentbook --cmds=whoami,ls,new,rm,pause,resume,ssh";
const BOAT_CMD = "boat api-key create agentbook --actions sandbox.read,sandbox.resume,sandbox.update,sandbox.create,sandbox.delete-own,snapshot.read,environment.read,environment.write,snapshot.write,file.read,sandbox.stop,account.read";
const keyStep = (cmd) => `<div><p class="step-t">1. Run this in your terminal</p><pre class="cmd"><code>${cmd}</code><button type="button" class="btn btn--sm" data-toast="Copied">${I("copy")}Copy</button></pre></div>${field("2. Paste the key it prints", "", secret())}`;
const leave = () => `<fieldset class="field cn-leave-out"><legend>Workspaces left out <small>their threads can't use it</small></legend><div class="conn-checks">${REPOS.slice(0, 6).map(([n]) => `<label><input type="checkbox">${n}</label>`).join("")}</div></fieldset>`;

const form = (h, body, foot, small) => ({ cls: `modal--add modal--form${small ? " modal--small" : ""}`, html: `<header class="viewer-h">${h}${X}</header><div class="modal-body">${body.map((s) => `<section class="modal-sec"><div class="stack">${s}</div></section>`).join("")}</div><footer class="modal-f">${foot}</footer>` });
const title = (k, t) => `${brand(k, 1)}<b class="viewer-t">${t}</b>`;
const KEEP = "Keep the one it has";
const keyNote = (k) => (["openai", "gemini", "jev"].includes(k) ? "Checked, then kept encrypted on agentbook-server. Never reaches an agent." : "Checked, then kept encrypted on agentbook-server.");

// What a kind's form asks, new or being changed.
function asks(k, edit) {
  const ph = edit ? KEEP : "";
  const keep = edit ? "leave it empty to keep the one it has" : "";
  const name = edit ? [field("Name", "", text("", KINDS[k][0]))] : [];
  if (k === "github" && edit)
    return [
      checks("What comes into your Tasks", [["Issues assigned to you", 1], ["Pull requests waiting for your review", 1]]),
      `<div><p class="sec-t">Sync issues from workspaces <small>13 of 13 on</small></p><div class="cn-repos"><div class="cn-repos-bar"><label class="cn-repos-search">${I("search")}<input type="search" placeholder="Filter 13 workspaces…"></label><button type="button" class="cn-repos-pill">Synced (13)</button></div><ul class="cn-repos-list is-scroll">${REPOS.map(([n, r]) => `<li class="cn-repo-row"><span class="cn-repo-link">${I("repo")}<span class="cn-repo-meta"><b>${n}</b><small>${r}</small></span></span><span class="seg cn-repo-seg" data-seg><button type="button">Off</button><button type="button" class="is-on">Assigned</button><button type="button">All</button></span></li>`).join("")}</ul></div></div>`,
      dest("Matching workspace") + toggle("Ticking an issue's task closes it on GitHub", "And unticking opens it again. A review's task goes once you've reviewed it."),
      field("Repos and organizations", "owner/name, or an organization's name; empty for all of them", text("All of them")) + name.join("") + field("Token", "signed in with GitHub; paste a token to use it instead", secret(KEEP)),
    ];
  if (k === "github") return [`<p class="modal-lede">Sign in with GitHub, and agentbook reads your repos and pull requests as you. Nothing comes into your Tasks until you pick it.</p>`, checks("What comes into your Tasks", [["Issues assigned to you", 0], ["Pull requests waiting for your review", 0]])];
  if (k === "linear")
    return [checks("Issues assigned to you, in", [["Triage", 0], ["Backlog", 0], ["Todo", 1], ["In Progress", 1]]) + field("Teams", "their keys, like ENG; empty for every team", text("Every team")), dest("No workspace") + toggle("Ticking a task closes its issue", "In its team's first done state. Unticking puts it back the way it was."), ...(edit ? [name.join("") + field("API key", "signed in with Linear; paste an API key to use it instead", secret(KEEP))] : [])];
  if (k === "datadog") return [field("API key", keep || "in Datadog: Organization Settings › API Keys", secret(ph)) + field("Application key", keep || "in Datadog: Organization Settings › Application Keys; give it read scopes only", secret(ph)) + field("Site", "", sel(["us5.datadoghq.com", "datadoghq.com", "datadoghq.eu"])) + name.join("")];
  if (k === "exe") return [edit ? name.join("") + field("API key", keep, secret(ph)) : keyStep(EXE_CMD)];
  if (k === "boat")
    return [(edit ? field("API key", keep, secret(ph)) : keyStep(BOAT_CMD)) + field("Wallet that pays", "personal, or an organization's name", text("", "personal")), field("Size of a new machine", "", sel(["default", "small", "large", "xlarge"])) + `<div class="two">${field("An idle machine stops after", "", sel(["5 minutes", "15 minutes", "30 minutes", "60 minutes"]))}${field("A busy one stops anyway after", "", sel(["2 hours", "4 hours", "8 hours", "24 hours"]))}</div>` + name.join("")];
  return [field("API key", keep || { openai: "from platform.openai.com › API keys", gemini: "from Google AI Studio", jev: "from TypeSafe's console" }[k], secret(ph)) + field("Day limit, in dollars", "past it, calls are refused until tomorrow", `<input type="number" value="5" min="0" step="0.5">`), leave()];
}

const MODALS = {
  machine() {
    const row = (k, about) => {
      const on = S.sbx[k];
      return `<div class="sbx-row">${brand(k)}<div class="sbx-t"><b>${KINDS[k][0]}</b><span class="sbx-st">${on ? `<i class="cn-dot cn-dot--ok"></i>Connected` : "Needs an API key"}</span><small>${about}</small></div>${on ? `<button class="btn btn--sm btn--dark" data-open="new:${k}:m">New machine</button>` : `<button class="btn btn--sm btn--line" data-open="setup:${k}">Connect</button>`}</div>`;
    };
    return {
      cls: "modal--add",
      html: `<header class="viewer-h"><b class="viewer-t">Add machine</b>${X}</header><div class="modal-body"><section class="modal-sec"><div class="setup-row is-open"><div class="setup-line"><span class="ico">${I("plus")}</span><span class="setup-name"><span class="setup-t"><b>Add a machine</b></span><small>Its Claude Code, Codex, Hermes and OpenClaw join yours</small></span></div><div class="setup-body connect-card"><p>Run this on the machine you want to add.</p><pre class="cmd">agentbook login</pre><div class="row-acts setup-copy"><button class="btn btn--sm btn--line" data-toast="Copied">${I("copy")}Copy</button></div><p>Open the link it prints, sign in, and match the code to the one on the machine. Once approved, it appears in <a href="#">Machines</a>. Manage its signing keys in <a href="#">Passkeys</a>.</p><button class="btn btn--sm btn--line" data-toast="As today">Pair directly to this page</button></div></div></section>
      <section class="modal-sec modal-sec--sbx"><div class="setup-line"><span class="ico">${I("cloud")}</span><span class="setup-name"><span class="setup-t"><b>Cloud Sandbox</b></span><small>On your own account there, so your agents work with every Mac off</small></span></div><div class="sbx">${row("exe", "A VM that stays on until you pause it. exe.dev bills by the month.")}${row("boat", "A sandbox that sleeps when it's idle. boat bills while it's on.")}</div></section>
      </div>`,
    };
  },
  new(k, from) {
    const h = (from ? back("machine") : "") + title(k, `New machine on ${KINDS[k][0]}`);
    const lede = k === "boat" ? "On while your agents work there, asleep 5 minutes after they go idle, and awake again when you send it something." : "A VM that installs agentbook and joins your account. It stays on until you pause it; agentbook resumes a paused one when you send it something.";
    const repo = field("A repo to start in", k === "boat" ? "on GitHub, as owner/repo; or none" : "a public one on GitHub, as owner/repo; or none", text("acme/platform"));
    const mid = k === "boat" ? `<div class="two">${field("Image", "", sel(["Basic · agentbook and Claude Code"]))}${field("Size", "", sel(["default · 4 vCPU, 8 GB"]))}</div>` : field("Claude Code", "", sel(["Signs in as you · your Claude plan", "exe.dev's gateway · billed by exe.dev"]));
    return form(h, [`<p class="modal-lede">${lede}</p>` + repo + mid + field("Its name", "as it shows among your machines", text(k === "boat" ? "platform-boat" : "platform-exe"))], `<span class="modal-note">${k === "boat" ? "Bills your boat account while it's on." : "Takes a few minutes, then you say yes to its code once."}</span><button class="btn" data-close>Cancel</button><button class="btn btn--dark" data-done="${KINDS[k][0]}: making the machine">Make the machine</button>`);
  },
  setup(k) {
    return form(back("machine") + title(k, `Connect ${KINDS[k][0]}`), asks(k, false), `<span class="modal-note">${keyNote(k)}</span><button class="btn" data-open="machine">Back</button><button class="btn btn--dark" data-connect="${k}" data-open="new:${k}:m">Connect and continue</button>`);
  },
  connect(k) {
    const signin = k === "github" || k === "linear";
    const n = KINDS[k][0];
    return form(title(k, `Connect ${n}`), asks(k, false), signin ? `<span class="modal-note">or <button class="link-btn" data-toast="As today">paste ${k === "github" ? "a token" : "an API key"}</button></span><button class="btn" data-close>Cancel</button><button class="btn btn--dark" data-done="Opens ${n}'s sign-in">${I("external")}Sign in with ${n}</button>` : `<span class="modal-note">${keyNote(k)}</span><button class="btn" data-close>Cancel</button><button class="btn btn--dark" data-connect="${k}" data-done="Connected ${n}">Connect</button>`);
  },
  edit(k) {
    return form(title(k, `Edit ${KINDS[k][0]}`), asks(k, true), `<span class="modal-note"></span><button class="btn" data-close>Cancel</button><button class="btn btn--dark" data-done="Saved.">Save</button>`);
  },
  image() {
    return form(title("boat", "New image"), [`<p class="modal-lede">What a new boat machine starts with: its agents, languages and services. You set those on its page next.</p>` + field("Its name", "", text("node-and-postgres"))], `<span class="modal-note"></span><button class="btn" data-close>Cancel</button><button class="btn btn--dark" data-done="Opens the image's page">Create</button>`, 1);
  },
  remove(k) {
    const note = KINDS[k][1] === "Tasks" ? "Its existing tasks stay on your list." : KINDS[k][1] === "Data" ? "Dashboards using it will stop answering." : `agentbook can't make or wake machines on ${KINDS[k][0]} after.`;
    return form(title(k, `Remove ${KINDS[k][0]}?`), [`<p class="modal-lede">${note}</p>`], `<span class="modal-note"></span><button class="btn" data-close>Cancel</button><button class="btn btn--red" data-done="Removed ${KINDS[k][0]}">Remove</button>`, 1);
  },
};

/* ---------- drawing it, and clicks ---------- */
const bar = () => `<i>Mock</i> <span class="seg"><button data-view="machines" class="${S.view === "machines" ? "is-on" : ""}">Add machine</button><button data-view="connectors" class="${S.view === "connectors" ? "is-on" : ""}">Connectors</button></span>${S.view === "machines" ? states() : ""}`;
const states = () => { const c = `${+S.sbx.exe}${+S.sbx.boat}`; return `<span class="seg" title="Which sandboxes are set up">${[["11", "Both set up"], ["01", "Only boat"], ["00", "Neither"]].map(([v, t]) => `<button type="button" data-sbx="${v}" class="${c === v ? "is-on" : ""}">${t}</button>`).join("")}</span>`; };
const dlg = document.getElementById("dlg");
function draw() {
  document.getElementById("view").innerHTML = S.view === "machines" ? machines() : connectors();
  document.getElementById("bar").innerHTML = bar();
  document.body.classList.toggle("has-modal", !!S.modal);
  if (!S.modal) return dlg.open && dlg.close();
  const [name, ...a] = S.modal.split(":");
  const m = MODALS[name](...a);
  dlg.className = `viewer modal ${m.cls}`;
  dlg.innerHTML = m.html;
  if (!dlg.open) dlg.show();
}
let tt;
function toast(t) {
  document.querySelector(".mk-toast")?.remove();
  document.body.insertAdjacentHTML("beforeend", `<div class="mk-toast">${t}</div>`);
  clearTimeout(tt);
  tt = setTimeout(() => document.querySelector(".mk-toast")?.remove(), 1800);
}
document.addEventListener("click", (e) => {
  if (e.target.id === "scrim") return (S.modal = null), draw();
  const b = e.target.closest("button, a");
  if (!b) return S.menu && ((S.menu = null), draw());
  if (b.tagName === "A") e.preventDefault();
  const d = b.dataset;
  if (b.parentElement.dataset.seg !== undefined) return [...b.parentElement.children].forEach((x) => x.classList.toggle("is-on", x === b));
  if (d.connect && d.connect in S.sbx) S.sbx[d.connect] = true;
  if (d.view) (S.view = d.view), (S.modal = d.view === "machines" ? "machine" : null), (S.menu = null);
  else if (d.sbx) S.sbx = { exe: d.sbx[0] === "1", boat: d.sbx[1] === "1" };
  else if (d.cat) S.cat = d.cat;
  else if (d.menu) S.menu = S.menu === d.menu ? null : d.menu;
  else if (d.open) (S.modal = d.open), (S.menu = null);
  else if (d.close !== undefined || d.done) S.modal = null;
  else if (d.toast) return (S.menu = null), toast(d.toast);
  else return;
  draw();
  if (d.done) toast(d.done);
});
document.addEventListener("keydown", (e) => e.key === "Escape" && S.modal && ((S.modal = null), draw()));
const at = new URLSearchParams(location.search);
if (at.get("view")) (S.view = at.get("view")), (S.modal = at.get("modal"));
if (at.get("sbx")) S.sbx = { exe: at.get("sbx")[0] === "1", boat: at.get("sbx")[1] === "1" };
draw();
