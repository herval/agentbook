// A clickable mock: one Share button on everything, with people, agents and a link anyone can open. Nothing is sent.
// #thread, #doc, #app, #group, #task, #agent, #new and #link start on those; /share after one opens Share, /on turns the
// link on too, /add opens Add.
{
const ROLES = [["view", "Viewer", "eye"], ["comment", "Commenter", "comment"], ["edit", "Editor", "pencil"], ["own", "Owner", "key"]];
const NAME = Object.fromEntries(ROLES.map(([id, name]) => [id, name]));
const ana = { id: "ana", name: "Ana Reis", person: true, hue: ["#0f766e", "#def3f0"] };
const ben = { id: "ben", name: "Ben Okafor", person: true, hue: ["#be185d", "#fbe3ee"] };
const cam = { id: "cam", name: "Cam Ito", person: true, hue: ["#a16207", "#f8efd8"] };
const claude = { id: "claude", name: "Claude", at: "brick" };
const codex = { id: "codex", name: "Codex", at: "laptop" };
const gemini = { id: "gemini", name: "Antigravity", at: "brick" };
const ALL = [ana, ben, cam, claude, codex, gemini];
const FOUR = ["view", "comment", "edit", "own"];
const THREE = ["view", "edit", "own"];
// `link`: whether anyone with the link sees the thing (none: no link there). `shows`: what the link opens, said by its
// switch. `people`: people only, no agents.
const THINGS = {
  thread: { title: "Checkout times out on slow cards", by: claude, sub: "Working on brick, 4 min ago", said: "The timeout was 5 seconds and slow banks take 8. I raised the limit to 20 and added a retry.", roles: FOUR, on: { ben: "comment" }, link: true, shows: "42 messages and the plan. No commands or code changes.", people: true },
  doc: { title: "Launch plan", emoji: "🚀", sub: "Edited 2 hours ago", said: "Beta opens on Monday to 200 people. Payments stay off until Thursday.", roles: FOUR, on: { ben: "edit", claude: "edit" }, link: false, shows: "This doc. The 2 docs inside stay closed: Budget, Legal." },
  app: { title: "Savings calculator", emoji: "🧮", sub: "Version 6", said: "Monthly deposit, rate and years, with the total as a chart.", roles: FOUR, on: {}, link: false, shows: "Version 6, with 12 saved rows. Nobody can change them." },
  group: { title: "Checkout", emoji: "🛒", sub: "8 threads, 3 docs", said: "Everything about paying: card errors, refunds and the new form.", roles: THREE, on: { ana: "edit", claude: "edit" }, link: false, shows: "The brief, and 1 of 11 things: Launch plan. The rest have no link." },
  task: { title: "Send the beta email", emoji: "✉️", sub: "Due Monday", said: "200 people, in two batches.", roles: THREE, on: {}, link: false, shows: "The title, note and due date. No threads." },
  agent: { title: "Claude", by: claude, sub: "On brick", said: "38 threads, 2 working", roles: FOUR, on: { ben: "comment" }, heads: "New threads shared with", people: true },
  new: { title: "", roles: FOUR, on: { ben: "comment" }, people: true },
};
const first = JSON.stringify(Object.fromEntries(Object.entries(THINGS).map(([k, t]) => [k, { on: t.on, link: t.link }])));
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const icon = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const who = (id) => ALL.find((x) => x.id === id);
const call = (x) => (x.person ? `@${x.id}` : x.name);
const face = (x, size = "") => (x.person ? `<span class="av ${size}" style="--hue:${x.hue[0]};--tint:${x.hue[1]}">${x.name[0]}</span>` : `<span class="av av--pic ${size}"><img src="${BIRDS[x.id]}" alt=""></span>`);
const you = (size = "") => `<span class="av ${size}" style="--hue:#121821;--tint:#e3e6ea">H</span>`;

let kind = "thread";
let open = false; // Share's panel
let menu = null; // { step: add | pick, at: the button's data-at, id }
let toast = null;

// Share says who sees the thing: a lock for only you, the faces of who's on it, a globe for anyone with the link.
function shareBtn(t) {
  const on = Object.keys(t.on).map(who);
  const says = t.link ? "Anyone with the link" : on.length ? `You, ${on.map((x) => x.name).join(", ")}` : "Only you";
  return `<button class="btn btn--line share-btn" type="button" data-share aria-haspopup="dialog" aria-expanded="${open}" aria-label="Share: ${esc(says)}">${t.link ? icon("globe") : on.length ? "" : icon("lock")}${on.length ? `<span class="faces">${on.slice(0, 3).map((x) => face(x, "av--xs")).join("")}</span>` : ""}Share</button>`;
}
function panel(t) {
  const row = (x, role) => `<div class="ctb">${face(x, "av--sm")}<div><b>${esc(x.name)}</b></div><button class="btn btn--sm btn--line role-pick" type="button" data-at="row-${x.id}" data-row="${x.id}" aria-haspopup="menu" aria-expanded="${menu?.at === `row-${x.id}`}" aria-label="${esc(x.name)}: ${NAME[role]}">${NAME[role]}${icon("down", "caret")}</button></div>`;
  const link = "link" in t && t.link !== undefined ? `<div class="share-link"><label class="switch"><span class="share-globe${t.link ? " is-on" : ""}">${icon("globe")}</span><b>Anyone with the link</b><input type="checkbox" role="switch" data-link ${t.link ? "checked" : ""}><span class="track"></span></label><p>${esc(t.shows)}</p></div><button class="btn btn--dark share-copy" type="button" data-copy>${icon("link")}Copy link</button>` : "";
  return `<section class="share-pop sharing" role="dialog" aria-label="Share"><h3 class="sharing-h">${t.heads || "Shared with"}<button class="icon-btn" type="button" data-close aria-label="Close">${icon("x")}</button></h3>
  <div class="ctb">${you("av--sm")}<div><b>You</b></div><span class="role role--owner">Owner</span></div>
  ${Object.entries(t.on).map(([id, r]) => row(who(id), r)).join("")}
  <div class="ctb ctb--new"><button class="ctb-add" type="button" data-at="add" data-add aria-haspopup="menu" aria-expanded="${menu?.at === "add"}"><span class="av av--sm">${icon("plus")}</span>Add</button></div>${link}</section>`;
}
const shareAt = (t) => `<div class="share-at">${shareBtn(t)}${open ? panel(t) : ""}</div>`;
function screen() {
  const t = THINGS[kind];
  if (kind === "link") return opened();
  if (kind === "new") return `<section class="card compose"><div class="words">Find out why the refund button does nothing on Safari</div><div class="compose-foot">${face(claude, "av--sm")}<b>Claude</b>${shareAt(t)}<button class="btn btn--dark" type="button" data-start>Start</button></div></section>`;
  return `<article class="card th"><div class="th-top">${t.by ? face(t.by) : `<span class="th-em">${t.emoji}</span>`}<div>${t.by && kind !== "agent" ? `<b>${esc(t.by.name)}</b>` : `<b>${kind === "agent" ? esc(t.title) : { doc: "Doc", app: "Artifact", group: "Group", task: "Task" }[kind]}</b>`}<p>${esc(t.sub)}</p></div>${shareAt(t)}</div>${kind === "agent" ? "" : `<h1>${esc(t.title)}</h1>`}<p class="said">${esc(t.said)}</p></article>`;
}
// What a stranger's browser shows for the thread's link: the copy on the relay, or nothing once the switch is off.
function opened() {
  const t = THINGS.thread;
  if (!t.link) return `<section class="card pub"><div class="pub-off"><h1>This link is off.</h1></div></section>`;
  const msg = (f, name, text) => `<div class="msg">${f}<div><b>${name}</b><p>${text}</p></div></div>`;
  return `<section class="card pub"><div class="pub-top"><b>agentbook</b><button class="btn btn--sm btn--line" type="button" data-own>Open in agentbook</button></div><div class="pub-in"><h1>${esc(t.title)}</h1><p>Shared by Herval, updated 4 minutes ago</p>${msg(you("av--sm"), "Herval", "People say checkout hangs, then fails. Can you find out why?")}${msg(face(claude, "av--sm"), "Claude", "The timeout was 5 seconds, and slow banks take up to 8. 31 payments failed that way this week.")}${msg(you("av--sm"), "Herval", "Raise the limit, and retry once.")}${msg(face(claude, "av--sm"), "Claude", "Done. The limit is 20 seconds with one retry. All 31 would have gone through.")}</div><div class="pub-foot"><span>Read only</span><button type="button" data-report>Report</button></div></section>`;
}
function menuHtml() {
  if (!menu) return "";
  const t = THINGS[kind];
  const head = (x, back) => `<div class="role-h">${back ? `<button class="icon-btn" type="button" data-back aria-label="Back">${icon("left")}</button>` : ""}${face(x, "av--xs")}<b>${esc(x.name)}</b></div>`;
  if (menu.step === "add") {
    const free = ALL.filter((x) => !t.on[x.id] && (x.person || !t.people));
    const row = (x) => `<button class="fb-row" type="button" data-who="${x.id}">${face(x, "av--xs")}<span class="fb-nm">${esc(x.name)}</span><span class="fb-n">${x.person ? `@${x.id}` : x.at}</span></button>`;
    const part = (label, xs) => (xs.length ? `<p class="pk-div">${label}</p>${xs.map(row).join("")}` : "");
    return `<div class="fb-list">${part("People", free.filter((x) => x.person))}${part("Agents", free.filter((x) => !x.person))}</div>`;
  }
  const x = who(menu.id);
  const on = t.on[x.id];
  return `${head(x, menu.at === "add")}<div class="fb-list">${t.roles.map((r) => { const [id, name, ic] = ROLES.find((y) => y[0] === r); return `<button class="fb-row fb-row--one${on === id ? " is-on" : ""}" type="button" role="menuitemradio" aria-checked="${on === id}" data-role="${id}">${icon(ic)}<span class="fb-nm">${name}</span><span class="fb-on">${on === id ? icon("check") : ""}</span></button>`; }).join("")}${on ? `<p class="pk-div"></p><button class="fb-row" type="button" data-remove>${icon("x")}<span class="fb-nm">Remove</span></button>` : ""}</div>`;
}
function draw() {
  document.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.kind === kind));
  $("#app").innerHTML = screen();
  const m = $("#menu");
  m.hidden = !menu;
  m.innerHTML = menuHtml();
  if (menu) {
    const b = $(`[data-at="${menu.at}"]`).getBoundingClientRect();
    const w = m.offsetWidth;
    const h = m.offsetHeight;
    m.style.left = `${Math.max(12, Math.min(menu.at === "add" ? b.left : b.right - w, innerWidth - w - 12))}px`;
    m.style.top = `${b.bottom + 6 + h > innerHeight - 8 ? Math.max(8, b.top - h - 6) : b.bottom + 6}px`;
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
  const t = THINGS[kind];
  const was = { ...t.on };
  if (role) t.on[id] = role;
  else delete t.on[id];
  menu = null;
  say(!role ? `${call(who(id))} removed.` : was[id] ? `${call(who(id))} is now ${/^[EO]/.test(NAME[role]) ? "an" : "a"} ${NAME[role]}.` : `${call(who(id))} added as ${NAME[role]}.`, () => (t.on = was));
}
document.addEventListener("change", (e) => {
  if (!("link" in e.target.dataset)) return;
  THINGS[kind].link = e.target.checked;
  say(e.target.checked ? "Anyone with the link can see this now." : "Link off. The copy is deleted.");
  draw();
  $("[data-link]")?.focus();
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) {
    if (e.target.closest("#menu, .share-link label")) return;
    if (menu) menu = null;
    else if (open && !e.target.closest(".share-pop")) open = false;
    else return;
    return draw();
  }
  const d = b.dataset;
  const at = menu?.at;
  if (d.kind) (kind = d.kind), (menu = null), (open = false), (toast = null);
  else if ("reset" in d) { const was = JSON.parse(first); for (const k in was) Object.assign(THINGS[k], was[k]); menu = toast = null; open = false; }
  else if ("share" in d) (open = !open), (menu = null);
  else if ("close" in d) (open = false), (menu = null);
  else if ("add" in d) menu = at === "add" ? null : { step: "add", at: "add" };
  else if (d.row) menu = at === d.at ? null : { step: "pick", at: d.at, id: d.row };
  else if (d.who) menu = { ...menu, step: "pick", id: d.who };
  else if ("back" in d) menu = { ...menu, step: "add" };
  else if (d.role) give(menu.id, d.role);
  else if ("remove" in d) give(menu.id, null);
  else if ("copy" in d) say("Link copied.");
  else if ("start" in d) say("Thread started.");
  else if ("own" in d) say("Opens on the reader's own agentbook.");
  else if ("report" in d) say("Opens a form to report this page.");
  else if ("undo" in d) toast.undo(), (toast = null);
  draw();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (menu || open)) { if (menu) menu = null; else open = false; draw(); } });
addEventListener("resize", draw);
function fromHash() {
  const [k, step] = location.hash.slice(1).split("/");
  if (THINGS[k] || k === "link") kind = k;
  open = !!step;
  if (step === "on") THINGS[kind].link = true;
  if (k === "link") (THINGS.thread.link = step !== "off"), (open = false);
  menu = step === "add" ? { step: "add", at: "add" } : null;
  draw();
}
addEventListener("hashchange", fromHash);
fromHash();
if (!location.hash) (open = true), draw();
}
