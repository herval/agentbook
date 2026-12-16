// Two ways for the Chat view to feel like chat, over mockups/chat-mode's made-up threads. Nothing is sent anywhere.
{
  const $ = (q) => document.querySelector(q);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
  const plain = (s) => esc(String(s).replace(/\*\*|`/g, ""));
  const ICON = {
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>', back: '<path d="m14.5 6-6 6 6 6"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
    archive: '<rect x="3" y="4" width="18" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/>', diff: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>', menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  };
  const I = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
  const ib = (n, label, act) => `<button class="ib" type="button" title="${label}" aria-label="${label}" data-act="${act || ""}">${I(n)}</button>`;
  const HUES = [252, 205, 165, 130, 28, 345, 300, 90, 12, 185, 225, 50];
  const T0 = Date.now();
  const T = THREADS.map((t, i) => {
    const c = t.c.filter((m) => m[0] === "you" || m[0] === "say").map((m) => ({ who: m[0], text: m[1], at: T0 - m[2] * 6e4 }));
    if (t.pr) c.push({ who: "link", pr: t.pr, at: c.at(-1).at });
    if (t.q) c.push({ who: "ask", text: t.q.title, code: t.q.perm, at: T0 - t.min * 6e4 });
    return { ...t, c, at: T0 - t.min * 6e4, h: HUES[i % HUES.length] };
  });
  const S = { v: new URLSearchParams(location.search).get("v") || (location.hash.includes("b") ? "b" : "a"), open: null, chip: "all", ch: "platform", neu: false, menu: false };
  const agent = (id) => AGENTS.find((a) => a.id === id);
  const chan = (id) => CHANNELS.find((c) => c.id === id);
  const byId = (id) => T.find((t) => t.id === id);
  const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const day = (at) => (new Date(at).toDateString() === new Date().toDateString() ? "Today" : new Date(at).toDateString() === new Date(Date.now() - 864e5).toDateString() ? "Yesterday" : new Date(at).toLocaleDateString([], { weekday: "long" }));
  const ago = (at) => { const m = Math.max(0, Math.round((Date.now() - at) / 6e4)); return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : "1d"; };
  const DOTS = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';
  const face = (t, size = "") => `<span class="av ${size}" style="--h:${t.h}" aria-hidden="true">${t.id[0].toUpperCase()}</span>`;
  const YOU = '<span class="av av--s you" aria-hidden="true">Y</span>';
  const needs = (t) => t.state === "needs";
  const live = (t) => t.state === "working";
  const step = (t) => t.steps?.[0] || "Working";
  const lastOf = (t) => t.c.filter((m) => m.who !== "link").at(-1);
  const where = (t) => chan(t.ch[0])?.kind === "dm" ? "" : ` in ${chan(t.ch[0])?.name}`;
  const picksOf = (t) => (live(t) ? [] : needs(t) ? t.q.options : t.replies || []);

  const said = (m) =>
    m.who === "link"
      ? `<a class="link" href="#" data-act="none"><small>Pull request #${m.pr.n}, ${m.pr.state === "merged" ? "merged" : m.pr.bad ? `<span class="bad">${m.pr.bad} check failing</span>` : "checks passed"}</small><b>${esc(m.pr.t)}</b></a>`
      : `<div class="b ${m.who === "you" ? "me" : "them"}${m.who === "ask" ? " ask" : ""}">${md(m.text)}${m.code ? `<code>${esc(m.code)}</code>` : ""}</div>`;
  const bubbles = (t) => {
    let was = 0;
    return t.c.map((m) => { const gap = m.at - was > 15 * 6e4; was = m.at; return (gap ? `<p class="when">${day(m.at)} ${clock(m.at)}</p>` : "") + said(m); }).join("") + (live(t) ? `<div class="b them live">${DOTS}<span>${esc(step(t))}</span></div>` : "");
  };
  const flat = (t) => {
    const out = [];
    for (const m of t.c) { const me = m.who === "you"; if (out.at(-1)?.me === me) out.at(-1).html += said(m); else out.push({ me, at: m.at, html: said(m) }); }
    if (live(t)) { const h = `<div class="b live">${DOTS}<span>${esc(step(t))}</span></div>`; if (out.at(-1)?.me === false) out.at(-1).html += h; else out.push({ me: false, at: Date.now(), html: h }); }
    return out.map((g) => `<div class="flat">${g.me ? YOU : face(t, "av--s")}<div><p class="by"><b>${g.me ? "You" : t.id}</b>${g.me ? "" : `<span>${agent(t.agent).name}</span>`}<time>${clock(g.at)}</time></p>${g.html}</div></div>`).join("");
  };
  const box = (ph) => `<form class="box">${ib("plus", "Attach")}<textarea rows="1" placeholder="${esc(ph)}" aria-label="${esc(ph)}"></textarea><button class="ib go" title="Send" aria-label="Send">${I("up")}</button></form>`;
  const picks = (t) => (picksOf(t).length ? `<div class="picks">${picksOf(t).map((p) => `<button class="pick" type="button" data-pick="${esc(p)}">${esc(p)}</button>`).join("")}</div>` : "");

  const conv = (t, cls, body) => `<main class="conv ${cls}"><header class="bar">${ib("back", "Back", "shut").replace('class="ib"', 'class="ib back"')}${face(t, "av--s")}<div class="w"><h2 class="cut">${esc(t.title)}</h2><p class="cut">${t.id}, ${agent(t.agent).name}${esc(where(t))}</p></div>${ib("diff", "Changes")}${ib("archive", "Archive", "archive")}${cls === "side" ? ib("x", "Close", "shut") : ""}</header><div class="stream"><div class="in">${body}</div></div>${picks(t)}${box(`Message ${t.id}`)}</main>`;
  const fresh = () => `<main class="conv"><header class="bar">${ib("back", "Back", "shut").replace('class="ib"', 'class="ib back"')}<div class="to">To <select aria-label="Agent" id="to-a">${AGENTS.filter((a) => !a.dm && a.on === "orchard").map((a) => `<option value="${a.id}">${a.name}</option>`)}</select> in <select aria-label="Workspace" id="to-w">${CHANNELS.filter((c) => c.kind === "ws").map((c) => `<option${c.id === "platform" ? " selected" : ""} value="${c.id}">${c.name}</option>`)}</select></div></header><div class="stream"><div class="in"></div></div>${box("New message")}</main>`;

  const A = () => {
    const inChip = (t, c) => c === "all" || (c === "needs" ? needs(t) : t.ch.includes(c));
    const chips = [["all", "All"], ["needs", "Needs you"], ...CHANNELS.filter((c) => c.kind === "ws").map((c) => [c.id, c.name])].filter(([c]) => T.some((t) => inChip(t, c)));
    const rows = T.filter((t) => inChip(t, S.chip)).sort((a, b) => lastOf(b).at - lastOf(a).at);
    const t = byId(S.open);
    return `<aside class="list side-a"><header class="list-h"><h1>Chat</h1>${ib("pen", "New thread", "new")}</header><div class="chips">${chips.map(([c, n]) => `<button class="chip" type="button" aria-pressed="${S.chip === c}" data-chip="${c}">${esc(n)}${c === "needs" ? `<span class="n">${T.filter(needs).length}</span>` : ""}</button>`).join("")}</div><div class="rows">${rows.map((x) => { const l = lastOf(x); return `<button class="row${x.id === S.open ? " is-on" : ""}${x.unread && x.id !== S.open ? " is-new" : ""}" type="button" data-open="${x.id}">${face(x)}<span><span class="t cut" style="display:block">${esc(x.title)}</span><span class="l${live(x) ? " is-live" : ""}">${live(x) ? DOTS : ""}<span class="cut">${live(x) ? esc(step(x)) : `${l.who === "you" ? "You: " : ""}${plain(l.text)}`}</span></span></span><span class="r"><time>${ago(l.at)}</time>${needs(x) ? '<span class="n" title="Needs you">1</span>' : x.unread && x.id !== S.open ? '<i class="dot" title="Unread"></i>' : ""}</span></button>`; }).join("")}</div></aside>${S.neu ? fresh() : t ? conv(t, "", bubbles(t)) : '<main class="conv"></main>'}`;
  };
  const B = () => {
    const item = (c) => { const n = T.filter((t) => t.ch.includes(c.id) && needs(t)).length; return `<button class="ch${c.id === S.ch ? " is-on" : ""}" type="button" data-ch="${c.id}">${c.kind === "ws" ? I("folder") : `<span class="emo">${c.emoji || face({ id: c.id, h: 42 }, "av--xs")}</span>`}<span class="cut">${esc(c.name)}</span>${n ? `<span class="n">${n}</span>` : ""}</button>`; };
    const list = (k, title) => `<h2 class="cat">${title}</h2>${CHANNELS.filter((c) => c.kind === k).map(item).join("")}`;
    const c = chan(S.ch);
    let was = "";
    const msgs = T.filter((t) => t.ch.includes(S.ch)).sort((a, b) => b.began - a.began).map((t) => {
      const at = t.start || T0 - t.began * 6e4;
      const d = day(at) !== was ? `<p class="when" style="text-align:center">${(was = day(at))}</p>` : "";
      const n = t.c.filter((m) => m.who !== "you" || m !== t.c[0]).length;
      const l = lastOf(t);
      return `${d}<div class="flat">${YOU}<div><p class="by"><b>You</b><time>${clock(at)}</time></p><p>${esc(t.ask)}</p><button class="rep${t.id === S.open ? " is-on" : ""}" type="button" data-open="${t.id}">${face(t, "av--xs")}<strong>${n} ${n === 1 ? "reply" : "replies"}</strong>${live(t) ? `<span class="is-live">${DOTS}</span><span class="cut">${esc(step(t))}</span>` : `<span class="cut">${plain(l.text)}</span><time>${ago(l.at)}</time>`}${needs(t) ? '<span class="n">1</span>' : ""}</button></div></div>`;
    }).join("");
    const t = byId(S.open);
    return `<nav class="chans${S.menu ? " is-open" : ""}" aria-label="Channels">${list("ws", "Workspaces")}${list("group", "Groups")}${list("dm", "Direct messages")}</nav><main class="conv main"><header class="bar">${ib("menu", "Channels", "menu").replace('class="ib"', 'class="ib back"')}<div class="w"><h2 class="cut">${esc(c.name)}</h2></div></header><div class="stream"><div class="in"><div class="msgs">${msgs}</div></div></div>${box(`New thread in ${c.name}`)}</main>${t ? conv(t, "side", flat(t)) : ""}`;
  };
  const draw = () => {
    const app = $("#app");
    const top = $(".rows")?.scrollTop || 0;
    app.className = `app ${S.v}-v${S.open || S.neu ? " has-open" : ""}`;
    app.innerHTML = S.v === "a" ? A() : B();
    if ($(".rows")) $(".rows").scrollTop = top;
    for (const s of document.querySelectorAll(".stream")) s.scrollTop = s.scrollHeight;
    for (const b of document.querySelectorAll("[data-v]")) b.setAttribute("aria-pressed", b.dataset.v === S.v);
  };
  const answer = (t) => setTimeout(() => {
    t.c.push({ who: "say", text: t.after || "Done. Say the word and I'll open a pull request.", at: Date.now() });
    t.state = "idle"; t.replies = null; t.unread = S.open !== t.id;
    draw();
  }, 2600);
  const say = (t, text) => { t.c.push({ who: "you", text, at: Date.now() }); t.state = "working"; t.steps = ["Thinking"]; draw(); answer(t); };
  const start = (text, ag, ch) => { const t = { id: ["jay", "robin", "ibis", "crane", "rook"][T.length % 5], agent: ag, ch: [ch], title: text.slice(0, 60), ask: text, c: [], state: "idle", began: 0, start: Date.now(), h: HUES[T.length % 12] }; T.push(t); S.neu = false; S.open = t.id; say(t, text); };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    const d = b.dataset;
    if (d.act === "none") e.preventDefault();
    if (d.v) { S.v = d.v; S.neu = false; S.open = innerWidth > 1000 ? "finch" : null; draw(); }
    else if (d.open) { S.open = d.open; S.neu = false; byId(d.open).unread = false; draw(); }
    else if (d.chip) { S.chip = d.chip; draw(); }
    else if (d.ch) { S.ch = d.ch; S.open = null; S.menu = false; draw(); }
    else if (d.pick) say(byId(S.open), d.pick);
    else if (d.act === "new") { S.neu = true; S.open = null; draw(); $("textarea").focus(); }
    else if (d.act === "shut") { S.open = null; S.neu = false; draw(); }
    else if (d.act === "menu") { S.menu = true; draw(); }
    else if (d.act === "archive") { T.splice(T.indexOf(byId(S.open)), 1); S.open = null; draw(); }
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = e.target.querySelector("textarea").value.trim();
    if (!text) return;
    if (S.neu) start(text, $("#to-a").value, $("#to-w").value);
    else if (S.v === "b" && !e.target.closest(".side")) { const c = chan(S.ch); start(text, c.agent || "claude", S.ch); }
    else say(byId(S.open), text);
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.matches("textarea")) { e.preventDefault(); e.target.form.requestSubmit(); } });
  document.addEventListener("input", (e) => { if (e.target.matches("textarea")) { e.target.style.height = "36px"; e.target.style.height = `${e.target.scrollHeight}px`; } });
  if (innerWidth > 1000) { S.open = "finch"; byId("finch").unread = false; }
  draw();
}
