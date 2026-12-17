// Today's cards, rows on the reply box (A) and tabs (B), over one made-up thread. Nothing is sent anywhere.
const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
const CLAUDE = "--hue: #6a4fd1; --tint: #eeeafb;", CODEX = "--hue: #d9434b; --tint: #fce8e9;";
const av = (who, size = "sm") => (who === "you" ? `<span class="av av--${size} you">Y</span>` : `<span class="av av--${size}" style="${who === "codex" ? CODEX : CLAUDE}">${who === "codex" ? "Co" : "C"}</span>`);
const NAME = { you: "You", quail: "Claude quail", ibis: "Claude ibis", wren: "Codex wren", finch: "Claude finch", plover: "Claude plover" };
const face = (n) => (n === "you" ? "you" : n === "wren" ? "codex" : "claude");

const MAIN = [
  { who: "you", at: "11:45", t: "<p>Make a widget with an embedded iframe or HTML. Put x.com posts in too if that works.</p>" },
  { who: "quail", at: "11:47", t: "<p>On it. Two kinds: a web page by URL, and HTML I write myself. Both run in a <b>sandbox</b>, so a page can't touch the dash.</p>" },
  { line: "Subagent finished: Read how the board draws widgets", id: "read", at: "11:52" },
  { who: "quail", at: "12:14", t: "<p>Both kinds work, and the smoke tests pass, 84 of 84.</p><p>x.com refuses to be shown in a frame, so a post is a screenshot that links to x.com.</p><p>Next is the docs page. Want the two kinds on one page, or a page each?</p>" },
];
const SUBS = [
  { id: "safari", kind: "Subagent", icon: "bot", name: "Try the widget in Safari", state: "run", at: "3m", say: "Take a screenshot at 390 px",
    steps: [["said", "Chrome and Firefox draw the frame the same. Safari next.", "12:13"], ["fold", "4 steps"], ["said", "Safari cuts the frame's bottom 12 px on a phone width.", "12:15"], ["run", "Take a screenshot at 390 px", "20s"]] },
  { id: "wren", kind: "Guest", face: "codex", name: "wren", state: "needs", at: "12:15", say: "Drop allow-same-origin from the frame?", title: "Review the frame's sandbox flags",
    msgs: [{ who: "you", at: "12:05", t: "<p>Review the frame's sandbox flags. Is any of them wider than the widget needs?</p>" }, { who: "wren", at: "12:15", t: "<p>One is: <code>allow-same-origin</code>. With that flag, a page from the dash's own address could read the dash's cookies.</p><p>No widget in the repo uses the flag.</p>" }], ask: { q: "Drop allow-same-origin from the frame?", a: ["Drop", "Keep"] } },
  { id: "ibis", kind: "Side thread", face: "claude", name: "ibis", state: "new", at: "12:16", say: "marked needs a sanitizer: raw HTML goes through", title: "Is marked safe for the HTML embeds?", back: true,
    msgs: [{ who: "you", at: "12:08", t: "<p>Check whether marked is safe for the HTML embeds, or needs a sanitizer</p>" }, { who: "ibis", at: "12:16", t: "<p>marked needs a sanitizer: raw HTML goes through, and has since v0.7. Run the output through DOMPurify before the frame gets any.</p><p>The frame's sandbox has no <code>allow-scripts</code>, so a script wouldn't run, but links and forms would.</p>" }] },
];
const IDLE = [
  { id: "finch", kind: "Side thread", face: "claude", name: "finch", state: "idle", at: "11:58", say: "Vimeo and YouTube both allow frames", title: "Which video sites allow frames?", back: true, msgs: [{ who: "you", at: "11:55", t: "<p>Which video sites can be shown in a frame?</p>" }, { who: "finch", at: "11:58", t: "<p>Vimeo and YouTube both allow frames, on their embed addresses only.</p>" }] },
  { id: "plover", kind: "Task", face: "claude", name: "plover", state: "idle", at: "11:56", say: "Opened #214: the widget's icon", title: "Draw the widget's icon", msgs: [{ who: "plover", at: "11:56", t: "<p>Opened #214: the widget's icon, in both themes.</p>" }] },
];
const READ = { id: "read", kind: "Subagent", icon: "bot", name: "Read how the board draws widgets", state: "done", at: "11:52", steps: [["fold", "9 steps"], ["said", "Each widget type is one function in render.ts. A new kind is a new function and a line in the list.", "11:52"]] };
const all = [...SUBS, ...IDLE, READ];

const q = new URLSearchParams(location.search);
const S = { look: q.get("look") || "a", open: q.get("open"), idle: q.has("idle"), seen: {}, said: {}, done: {} };
if (S.open) S.seen[S.open] = 1;
const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const bubble = (m) => `<div class="cmt${m.who === "you" ? "" : " cmt-agent"}" style="${m.who === "wren" ? CODEX : CLAUDE}">${av(face(m.who))}<div class="cmt-wide"><div class="cmt-bub"><b>${NAME[m.who]}</b><div class="md">${m.t}</div></div><div class="cmt-meta"><span>${m.at}</span></div></div></div>`;
const askBox = (x) => (!x.ask || S.done[x.id] ? "" : `<div class="ask"><p class="ask-flag">${I("hand")}Asks you</p><p class="ask-q">${x.ask.q}</p><div class="ask-acts">${x.ask.a.map((a, i) => `<button class="btn${i ? "" : " btn--dark"}" type="button" data-ans="${x.id}">${a}</button>`).join("")}</div></div>`);
const runsOn = (id) => (id === "wren" ? [["chip", "gpt-6-astra"], ["gauge", "high"], ["hand", "Auto"]] : [["chip", "Opus"], ["gauge", "extra high"], ["hand", "Auto"]]);
const box = (id, ph, opts = true) => `<form class="cmt-form" data-say="${id}"><div class="cmt-in">${av("you")}<div class="text-box"><input placeholder="${ph}" aria-label="${ph}"><button class="icon-btn" type="button" aria-label="Attach files">${I("clip")}</button><button class="btn btn--dark" type="submit" aria-label="Send">${I("arrowUp")}</button></div></div></form>${opts ? `<div class="cmt-opts launch-opts">${runsOn(id).map(([i, v]) => `<button class="opt" type="button">${I(i)}<span class="opt-v">${v}</span></button>`).join("")}</div>` : ""}`;
const steps = (x) => `<ol class="steps wk-steps subx-steps" style="${CLAUDE} margin-left: 0">${x.steps.map(([k, t, at]) => (k === "said" ? `<li class="said"><span>${t}</span><time>${at}</time></li>` : k === "fold" ? `<li class="more subx-fold"><button type="button">${I("down")}${t}</button></li>` : `<li class="run"><span>${t}</span><time>${at}</time></li>`)).join("")}</ol>`;
const mine = (id) => (S.said[id] || []).map((t) => bubble({ who: "you", at: "now", t: `<p>${esc(t)}</p>` })).join("");
const state = (x) => (x.state === "needs" && S.done[x.id] ? "run" : x.state === "new" && S.seen[x.id] ? "idle" : x.state);
const say = (x) => (S.done[x.id] ? "Working" : x.say || "");
const backBtn = (x) => (x.back ? `<div class="st-acts" style="margin-left: 36px"><button class="btn btn--sm" type="button">${I("undo")}Bring back</button></div>` : "");

/* ---------- today ---------- */
function card(x) {
  const open = x.state === "needs" || x.state === "new";
  const head = `<div class="subx-h"><button class="subx-t" type="button"><span class="rt-dot rt-dot--${x.state === "needs" ? "wait" : x.state === "run" ? "run" : "off"}"></span><b>${x.name}</b><small>${x.kind}${x.state === "run" ? ` · ${x.say}` : x.state === "new" ? " · Replied" : ""}</small><span class="sr-m">${x.state === "run" ? "step 7 · 3m" : x.state === "needs" ? "12m" : "Idle · now"}</span></button>${x.state === "run" ? `<button class="btn btn--line btn--sm btn--ic sr-stop" type="button" aria-label="Stop">${I("stop")}</button>` : ""}<a class="subx-open btn btn--ic btn--sm" aria-label="Open">${I("external")}</a><button class="subx-chev" type="button" aria-hidden="true">${I("down")}</button></div>`;
  const msg = (m, i, l) => `<div class="subx-msg${m.who === "you" ? " you" : ""}${i < l.length - 1 ? " is-old" : ""}">${av(face(m.who))}<div class="subx-bub"><b class="who">${NAME[m.who]} <time>${m.at}</time></b><div class="md">${m.t}</div></div></div>`;
  const body = open ? `<div class="subx-body"><div class="subx-chat">${x.msgs.map(msg).join("")}${askBox(x)}</div><div class="comments subx-reply">${box(x.id, "Reply to this thread, or / for commands…")}</div>${x.back ? `<div class="st-acts"><button class="btn btn--sm" type="button">${I("undo")}Bring back</button></div>` : ""}</div>` : "";
  return `<div class="cmt cmt-agent cmt-marks" style="${x.face === "codex" ? CODEX : CLAUDE}">${av(x.face || "claude")}<div class="cmt-wide"><div class="subx-list"><div class="subx${x.state === "new" ? "" : " is-on"}${open ? " is-open" : ""}">${head}${body}</div></div><div class="cmt-meta"><span>${x.state === "run" ? "12:13" : x.at}</span></div></div></div>`;
}

/* ---------- the conversation ---------- */
const convo = () => `<button class="more-c" type="button">View all 9 messages</button>${MAIN.map((m) => (m.line ? (S.look === "today" ? `<div class="cmt cmt-agent cmt-marks" style="${CLAUDE}">${av("claude")}<div class="cmt-wide"><div class="subx-list"><div class="subx"><div class="subx-h"><button class="subx-t" type="button"><span class="rt-dot rt-dot--ok"></span><b>${READ.name}</b><small>Subagent</small><span class="sr-m">Done · 25m</span></button><button class="subx-chev" type="button" aria-hidden="true">${I("down")}</button></div></div></div><div class="cmt-meta"><span>${m.at}</span></div></div></div>` : `<button class="sline" type="button" data-open="${m.id}">${I("bot")}<span>${m.line}</span></button>`) : bubble(m))).join("")}${mine("main")}`;

/* ---------- A: rows on the reply box ---------- */
function row(x) {
  const st = state(x);
  return `<button class="srow ${st === "needs" ? "needs" : st === "new" ? "is-new" : st === "idle" ? "idle" : ""}${S.open === x.id ? " is-open" : ""}" type="button" data-open="${x.id}" style="${x.face === "codex" ? CODEX : CLAUDE}">${x.face ? av(x.face, "xs") : `<span class="ic">${I(x.icon)}</span>`}<b>${x.name}</b><span class="srow-say">${say(x)}</span>${st === "needs" ? '<span class="chip chip--sun">Asks you</span>' : st === "run" ? `<i class="pulse"></i><time>${S.done[x.id] ? "now" : x.at}</time>` : `${st === "new" ? '<i class="new"></i>' : ""}<time>${x.at}</time>`}</button>`;
}
const rows = () => `<div class="srows"><div class="srows-h"><span>Subthreads</span><button type="button" data-idle aria-expanded="${S.idle}">${IDLE.length} idle${I("down")}</button></div>${S.idle ? IDLE.map(row).join("") : ""}${SUBS.map(row).join("")}<div class="box">${box("main", "Reply to quail")}</div></div>`;
function pane(x) {
  const st = state(x);
  return `<aside class="card spane" aria-label="${x.name}"><div class="spane-h"><button class="icon-btn back" type="button" data-close aria-label="Back">${I("back")}</button><div class="t"><b>${x.title || x.name}</b><small>${x.title ? `${x.name} · ` : ""}${x.kind}${st === "run" ? '<i class="pulse"></i>' : ""}</small></div>${st === "run" ? `<button class="btn btn--line btn--sm" type="button">${I("stop")}Stop</button>` : ""}<button class="icon-btn" type="button" aria-label="Open in full" title="Open in full">${I("external")}</button><button class="icon-btn x" type="button" data-close aria-label="Close" title="Close">${I("x")}</button></div><div class="spane-b"><div class="comments">${inside(x)}</div></div><div class="spane-f">${box(x.id, x.steps ? "Write to this subagent" : `Reply to ${x.name}`, !x.steps)}</div></aside>`;
}
const inside = (x) => `${x.steps ? steps(x) : x.msgs.map((m) => bubble(m)).join("")}${askBox(x)}${backBtn(x)}${mine(x.id)}`;

/* ---------- B: tabs ---------- */
function tabs() {
  const tab = (id, html, name) => `<button class="stab" type="button" role="tab" aria-selected="${(S.open || "main") === id}" data-tab="${id}" title="${name}">${html}</button>`;
  return `<div class="stabs" role="tablist">${tab("main", `${av("claude", "xs")}<span>quail</span>`, "quail")}${[...SUBS].reverse().map((x) => { const st = state(x); return tab(x.id, `${x.face ? av(x.face, "xs") : I(x.icon)}<span>${x.name}</span>${st === "needs" ? '<i class="need"></i>' : st === "new" ? '<i class="new"></i>' : st === "run" ? `<i class="pulse" style="${CLAUDE}"></i>` : ""}`, x.name); }).join("")}${IDLE.map((x) => tab(x.id, `${av(x.face, "xs")}<span>${x.name}</span>`, x.name)).join("")}</div>`;
}

const about = `<aside class="rail mk-side"><section class="card rail-card"><h3 class="rail-h">About this thread</h3><dl class="kv"><dt>Agent</dt><dd><b>Claude @ orchard</b></dd><dt>Posted as</dt><dd>quail</dd><dt>Project</dt><dd>dashy, on main</dd><dt>Started</dt><dd>Dec 17, 11:45 AM</dd><dt>Model</dt><dd>Opus 5.5</dd><dt>Context</dt><dd>63k tokens</dd></dl></section></aside>`;

function draw() {
  const x = S.open && S.open !== "main" ? all.find((y) => y.id === S.open) : null;
  for (const b of document.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", String(b.dataset.look === S.look));
  const body =
    S.look === "today" ? `<div class="comments">${convo()}${SUBS.map(card).join("")}</div><div class="comments">${box("main", "Reply, or / for commands…")}</div>`
    : S.look === "a" ? `<div class="comments">${convo()}</div>${rows()}`
    : `${tabs()}<div class="comments" style="min-height: 320px; align-content: start">${x ? inside(x) : convo()}</div><div class="comments">${box(x ? x.id : "main", x ? (x.steps ? "Write to this subagent" : `Reply to ${x.name}`) : "Reply to quail", !x?.steps)}</div>`;
  const beside = S.look === "a" && x;
  document.getElementById("app").innerHTML = `<div class="sess-shell${beside ? " has-sub" : ""}"><main class="mk-main"><article class="card post post--full" style="${CLAUDE}"><header class="post-head"><span class="av" style="${CLAUDE}">C<i class="on"></i></span><div class="post-who"><b>Claude quail</b><div class="post-meta"><span class="chip">${I("folder")}<span>dashy</span></span><span class="chip chip--branch">main</span><span>3m</span></div></div></header><h1 class="post-title post-title--big">Add an embed widget to dashy</h1>${body}</article></main>${beside ? pane(x) : about}</div>`;
}
document.addEventListener("click", (e) => {
  const at = (s) => e.target.closest(s);
  let b;
  if ((b = at("[data-look]"))) { S.look = b.dataset.look; S.open = null; draw(); bottom(); return; }
  if ((b = at("[data-ans]"))) { S.done[b.dataset.ans] = 1; (S.said[b.dataset.ans] ||= []).push(b.textContent); return draw(); }
  if (at("[data-close]")) { S.open = null; return draw(); }
  if (at("[data-idle]")) { S.idle = !S.idle; return draw(); }
  if ((b = at("[data-open]") || at("[data-tab]"))) {
    const id = b.dataset.open || b.dataset.tab;
    S.open = S.open === id && b.dataset.open ? null : id;
    S.seen[id] = 1;
    if (S.look === "b" && b.dataset.open) scrollTo(0, 0);
    draw();
  }
});
document.addEventListener("submit", (e) => {
  e.preventDefault();
  const i = e.target.querySelector("input");
  if (!i.value.trim()) return;
  (S.said[e.target.dataset.say] ||= []).push(i.value.trim());
  draw();
});
const bottom = () => requestAnimationFrame(() => scrollTo(0, document.documentElement.scrollHeight));
draw();
bottom();
