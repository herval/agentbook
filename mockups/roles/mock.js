// A clickable mock: who's on a thing and what each may do, on a page, a group, a task and a thread. Nothing is sent.
// #page, #group, #task and #thread start on those; #page/add, /pick, /editor, /owner, /row and /mention on a step.
const ROLES = [["view", "Viewer", "eye"], ["comment", "Commenter", "comment"], ["edit", "Editor", "pencil"], ["own", "Owner", "key"]];
const NAME = Object.fromEntries(ROLES.map(([id, name]) => [id, name]));
const ana = { id: "ana", name: "Ana Reis", person: true, hue: ["#0f766e", "#def3f0"] };
const ben = { id: "ben", name: "Ben Okafor", person: true, hue: ["#be185d", "#fbe3ee"] };
const cam = { id: "cam", name: "Cam Ito", person: true, hue: ["#a16207", "#f8efd8"] };
const claude = { id: "claude", name: "Claude", at: "brick-3" };
const codex = { id: "codex", name: "Codex", at: "hervalm5" };
const gemini = { id: "gemini", name: "Antigravity", at: "brick-3" };
const ALL = [ana, ben, cam, claude, codex, gemini];
// `roles`: the ones there. `threads`: your private ones there, which `shows` says who would see.
const THINGS = {
  page: { title: "Launch plan", emoji: "🚀", roles: ["view", "comment", "edit", "own"], on: { ben: "comment", claude: "edit" }, threads: ["Checkout timeout", "Beta email"], shows: ["edit", "own"], say: "Comment", said: " check the sign-up numbers" },
  group: { title: "Checkout", emoji: "🛒", roles: ["view", "edit", "own"], on: { ben: "edit", claude: "edit" }, threads: ["Checkout timeout", "Refund button", "Card errors"], shows: ["view", "edit", "own"], say: "Broadcast", said: " take the card errors" },
  task: { title: "Send the beta email", emoji: "", roles: ["view", "edit", "own"], on: { ben: "view", claude: "edit" }, threads: ["Beta email"], shows: ["view", "edit", "own"] },
  thread: { title: "Checkout timeout", emoji: "", roles: ["view", "comment", "edit", "own"], on: { ben: "comment" }, threads: [], shows: [], people: true, runs: "Claude on brick-3" },
};
const start = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(THINGS).map(([k, t]) => [k, t.on]))));
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const who = (id) => ALL.find((x) => x.id === id);
const call = (x) => (x.person ? `@${x.id}` : x.name);
const face = (x, size = "") => (x.person ? `<span class="av ${size}" style="--hue:${x.hue[0]};--tint:${x.hue[1]}">${x.name[0]}</span>` : `<span class="av av--pic ${size}"><img src="${BIRDS[x.id]}" alt=""></span>`);
const list = (xs) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

let kind = "page";
let menu = null; // { step: add | pick | sure, at: the button's data-at, id, role }
let mention = "view";
let toast = null;

// What to say before someone gets a role: what of yours they'd see, or run. Nothing for an agent of yours.
function sure(x, role) {
  const t = THINGS[kind];
  if (!x.person) return "";
  const was = t.on[x.id];
  const does = [];
  if (role === "own") does.push("add people", `make ${t.title} public`);
  if (t.runs && (role === "edit" || role === "own") && was !== "edit" && was !== "own") does.push(`run ${t.runs}`);
  const n = t.threads.length;
  if (n && t.shows.includes(role) && !t.shows.includes(was)) does.push(`see ${n === 1 ? "your private thread" : `${n} private threads`}: ${t.threads.join(", ")}`);
  return does.length ? `@${x.id} can ${list(does)}.` : "";
}

function rows() {
  const t = THINGS[kind];
  const row = (x, role) => `<div class="ctb"><span class="mk-face">${face(x)}</span><div><b>${esc(x.person ? x.name : x.name)}</b><p class="muted">${esc(x.person ? `@${x.id}` : x.at)}</p></div><button class="btn btn--sm btn--line role-pick" type="button" data-at="row-${x.id}" data-row="${x.id}" aria-haspopup="menu" aria-expanded="${menu?.at === `row-${x.id}`}" aria-label="${esc(x.name)}: ${NAME[role]}">${NAME[role]}${icon("down", "caret")}</button></div>`;
  const on = Object.entries(t.on).map(([id, role]) => [who(id), role]);
  return `<div class="ctb"><span class="av" style="--hue:#121821;--tint:#e3e6ea">H</span><div><b>You</b></div><span class="role role--owner">Owner</span></div>${on.map(([x, r]) => row(x, r)).join("")}
  <div class="ctb ctb--new"><button class="ctb-add" type="button" data-at="add" data-add aria-haspopup="menu" aria-expanded="${menu?.at === "add"}"><span class="av">${icon("plus")}</span>Add</button></div>`;
}
function box() {
  const t = THINGS[kind];
  if (!t.say) return "";
  const known = t.on.codex;
  return `<section class="card box mk-say"><div class="mk-words"><span class="mk-at">@Codex</span>${esc(t.said)}</div><div class="mk-foot">${known ? "" : `${face(codex, "av--xs")}<span>Adds Codex as</span><button class="btn btn--sm btn--line role-pick" type="button" data-at="mention" data-mention aria-haspopup="menu" aria-expanded="${menu?.at === "mention"}" aria-label="Codex: ${NAME[mention]}">${NAME[mention]}${icon("down", "caret")}</button>`}<button class="btn btn--dark btn--sm mk-send" type="button" data-send>${t.say}</button></div></section>`;
}
function menuHtml() {
  if (!menu) return "";
  const t = THINGS[kind];
  const roleRows = (on) => t.roles.map((r) => { const [id, name, ic] = ROLES.find((x) => x[0] === r); return `<button class="fb-row fb-row--one${on === id ? " is-on" : ""}" type="button" role="menuitemradio" aria-checked="${on === id}" data-role="${id}">${icon(ic)}<span class="fb-nm">${name}</span><span class="fb-on">${on === id ? icon("check") : ""}</span></button>`; }).join("");
  const head = (x, back) => `<div class="mk-mh">${back ? `<button class="icon-btn" type="button" data-back aria-label="Back">${icon("left")}</button>` : ""}${face(x, "av--xs")}<b>${esc(x.name)}</b></div>`;
  if (menu.step === "add") {
    const free = ALL.filter((x) => !t.on[x.id] && (x.person || !t.people));
    const row = (x) => `<button class="fb-row" type="button" data-who="${x.id}">${face(x, "av--xs")}<span class="fb-nm">${esc(x.name)}</span><span class="fb-n">${x.person ? `@${x.id}` : x.at}</span></button>`;
    const part = (label, xs) => (xs.length ? `<p class="pk-div">${label}</p>${xs.map(row).join("")}` : "");
    return `<div class="fb-list">${part("People", free.filter((x) => x.person))}${part("Agents", free.filter((x) => !x.person))}</div>`;
  }
  const x = who(menu.id);
  if (menu.step === "sure") return `${head(x, true)}<p class="mk-sure">${esc(sure(x, menu.role))}</p><button class="btn btn--dark mk-go" type="button" data-go>${t.on[x.id] ? "Make" : "Add as"} ${NAME[menu.role]}</button>`;
  const on = menu.at === "mention" ? mention : t.on[x.id];
  return `${head(x, menu.at === "add")}<div class="fb-list">${roleRows(on)}${t.on[x.id] ? `<p class="pk-div"></p><button class="fb-row" type="button" data-remove>${icon("x")}<span class="fb-nm">Remove</span></button>` : ""}</div>`;
}
function draw() {
  const t = THINGS[kind];
  document.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kind === kind));
  $("#app").innerHTML = `<header class="mk-title">${t.emoji ? `<span>${t.emoji}</span>` : ""}<h1>${esc(t.title)}</h1></header><section class="card box"><h3 class="sharing-h">Shared with <span class="muted">${Object.keys(t.on).length}</span></h3>${rows()}</section>${box()}`;
  const m = $("#menu");
  m.hidden = !menu;
  m.innerHTML = menuHtml();
  if (menu) {
    const b = $(`[data-at="${menu.at}"]`).getBoundingClientRect();
    const w = m.offsetWidth;
    const h = m.offsetHeight;
    m.style.left = `${Math.max(12, Math.min(menu.at === "add" ? b.left : b.right - w, innerWidth - w - 12))}px`;
    m.style.top = `${b.bottom + 6 + h > innerHeight - 8 && b.top - h - 6 > 48 ? b.top - h - 6 : b.bottom + 6}px`;
  }
  const s = $("#toast");
  s.hidden = !toast;
  s.innerHTML = toast ? `${esc(toast.text)}${toast.undo ? `<button class="toast-act" type="button" data-undo>Undo</button>` : ""}` : "";
}
let timer;
function say(text, undo) {
  toast = { text, undo };
  clearTimeout(timer);
  timer = setTimeout(() => ((toast = null), draw()), 5000);
}
function give(id, role) {
  const on = THINGS[kind].on;
  const was = { ...on };
  const t = THINGS[kind];
  const had = on[id];
  if (role) on[id] = role;
  else delete on[id];
  menu = null;
  say(!role ? `${call(who(id))} removed.` : had ? `${call(who(id))} is now ${/^[EO]/.test(NAME[role]) ? "an" : "a"} ${NAME[role]}.` : `${call(who(id))} added as ${NAME[role]}.`, () => (t.on = was));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) {
    if (menu && !e.target.closest("#menu")) (menu = null), draw();
    return;
  }
  const d = b.dataset;
  const at = menu?.at;
  if (d.kind) (kind = d.kind), (menu = null), (mention = "view");
  else if ("reset" in d) for (const k in start) (THINGS[k].on = { ...start[k] }), (menu = null), (mention = "view"), (toast = null);
  else if ("add" in d) menu = at === "add" ? null : { step: "add", at: "add" };
  else if (d.row) menu = at === d.at ? null : { step: "pick", at: d.at, id: d.row };
  else if ("mention" in d) menu = at === "mention" ? null : { step: "pick", at: "mention", id: "codex" };
  else if (d.who) menu = { ...menu, step: "pick", id: d.who };
  else if ("back" in d) menu = { ...menu, step: menu.step === "sure" ? "pick" : "add" };
  else if (d.role && at === "mention") (mention = d.role), (menu = null);
  else if (d.role && THINGS[kind].on[menu.id] === d.role) menu = null;
  else if (d.role && sure(who(menu.id), d.role)) menu = { ...menu, step: "sure", role: d.role };
  else if (d.role) give(menu.id, d.role);
  else if ("go" in d) give(menu.id, menu.role);
  else if ("remove" in d) give(menu.id, null);
  else if ("send" in d) THINGS[kind].on.codex ? say("Sent.") : give("codex", mention);
  else if ("undo" in d) toast.undo(), (toast = null);
  draw();
});
document.addEventListener("keydown", (e) => e.key === "Escape" && menu && ((menu = null), draw()));
addEventListener("resize", draw);
function fromHash() {
  const [k, step] = location.hash.slice(1).split("/");
  if (THINGS[k]) kind = k;
  menu = { add: { step: "add", at: "add" }, pick: { step: "pick", at: "add", id: "ana" }, editor: { step: "sure", at: "add", id: "ana", role: "edit" }, owner: { step: "sure", at: "add", id: "ana", role: "own" }, row: { step: "pick", at: "row-ben", id: "ben" }, mention: { step: "pick", at: "mention", id: "codex" } }[step] || null;
  draw();
}
addEventListener("hashchange", fromHash);
fromHash();
