{
  // The demo's threads, shortened, unless the page has rows of its own (rows.js). `ask`: what its row shows.
  const C = ["#6a4fd1", "#eeeafb", "C"], X = ["#d9434b", "#fce8e9", "Co"], P = ["#d9434b", "#fce8e9", "🦆"];
  const ROWS = window.MOCK_ROWS?.({ C, X, P }) || [
    { id: "osprey", a: C, t: "Move the SIEM log sinks to Datadog", w: "Claude osprey · orchard · platform", at: "1m",
      ask: { html: "Wants to run <code>terraform apply -target=module.siem_sinks</code>", acts: ["Allow", "Deny"], reply: true } },
    { id: "heron", a: C, t: "Build the menubar popover", w: "Claude heron · orchard · tinyshop", at: "2m",
      ask: { q: "Which menubar icon for tinyshop?", acts: ["Outline", "Filled", "Status dot"], note: "Goes with Outline at 23:45", reply: true } },
    { id: "dunlin", a: C, t: "What's in the Ledgerly renewal", w: "Claude dunlin · orchard · platform", at: "6m",
      ask: { q: "3 clauses of 41 matter; one means deciding by Sep 1", acts: ["Renew it", "Ask them to keep 12 months", "Not now"], even: true, reply: true } },
    { id: "pipit", a: C, t: "The bomber short: voice, title and cover", w: "Claude pipit · orchard · shorts", at: "20m",
      ask: { q: "YouTube Studio wants a sign-in code only your phone gets", open: "3 steps", done: "Done, go on", steps: ["Open the code YouTube texted you, and type it in the empty field", "Then this one, for the backup prompt: <code>TNY-4821-OK</code>", "Click <b>Next</b>"] } },
    { id: "kestrel", a: C, t: "Speed up the importer", w: "Claude kestrel · orchard · platform", at: "34m",
      ask: { q: "Stopped by your usage limit, which reset at 14:00", acts: ["Retry"] } },
    { id: "curlew", a: C, t: "What to watch on checkout", w: "Claude curlew · orchard · platform", at: "48m",
      ask: { q: "4 setups, none needs the others. Pick the ones you want", open: "Pick from 4", picks: [["Tax lookups per cart", "Alert when a cart takes more than 3"], ["Failed payments by reason", "A weekly table from the ledger"], ["Slow carts", "Carts over 2 s to price"], ["ERP sync lag", "A page when it's over an hour"]], reply: true } },
    { id: "tern", a: C, t: "Ask Ledgerly to raise our batch limit", w: "Claude tern · orchard · platform", at: "1h",
      ask: { q: "The email's ready to send", open: "Read it", done: "Send", mail: true, reply: true } },
    { id: "plover", a: C, t: "Forecast next quarter's BigQuery bill", w: "Claude plover · orchard · platform", at: "2h",
      ask: { q: "What growth should the forecast assume?", text: "Your answer" } },
    { id: "finch", a: C, t: "Cut dead tests from core-api", w: "Claude finch · orchard · platform", live: true, at: "now" },
    { id: "fairywren", a: X, t: "Bump the parser", w: "Codex fairywren · dashy", live: true, at: "3m" },
    { id: "pintail", a: P, t: "Tokyo trip video", w: "Pato pintail · tower via orchard", live: true, at: "5m" },
    { id: "lark", a: C, t: "Dinner on Friday, and the Tokyo fare", w: "Claude lark · orchard · platform", at: "9m" },
    { id: "tui", a: C, t: "What the tower sync script does to files", w: "Claude tui · orchard · ops", at: "2h" },
    { id: "kite", a: C, t: "Shorten the composer's option labels", w: "Claude kite · orchard · dashy", done: true, at: "3h" },
  ];
  const MAIL = { to: "To support@ledgerly.io", subject: "Raising our taxRates batch limit", body: "Hi Ledgerly team,\n\nWholesale carts go up to 600 lines, and your batch limit is 200, so a big cart takes three calls. Could you raise our limit to 1,000 lines a call?\n\nThanks,\nOscar" };
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const st = { look: new URLSearchParams(location.search).get("look") || "box", open: {}, reply: {}, said: {}, picks: {} };
  for (const id of (new URLSearchParams(location.search).get("open") || "").split(",")) if (id) st.open[id] = true;

  const btn = (id, label, cls = "") => `<button class="btn btn--sm ${cls}" type="button" data-say="${esc(label)}" data-id="${id}">${esc(label)}</button>`;
  // What answers it. What a couple of lines can't show (a draft, steps, a list to pick from) unfolds in the box, and its
  // button is under it: nothing is sent that you haven't seen.
  const controls = (r, opened) => {
    const a = r.ask, id = r.id;
    const form = (label, hint, send) => `<form class="say" data-id="${id}"><input type="text" aria-label="${esc(label)}" placeholder="${esc(hint)}"><button class="btn btn--sm btn--dark" type="submit">${send}</button></form>`;
    // No Reply beside buttons that answer it: on a phone it took a line of its own. The title opens the thread, for other words.
    const reply = a.reply && !a.acts?.length && !st.reply[id] ? `<button class="btn btn--sm" type="button" data-reply="${id}">Reply</button>` : "";
    const typed = st.reply[id] ? form("Your reply", "Reply", "Send") : "";
    const acts = (inner) => (inner ? `<div class="acts">${inner}</div>` : "");
    if (a.text) return form("Your answer", a.text, "Send");
    if (a.acts) return acts(a.acts.map((x, i) => btn(id, x, i || a.even ? "" : "btn--dark")).join("") + reply + (a.note ? `<span class="note">${esc(a.note)}</span>` : "")) + typed;
    if (!opened) return acts(`<button class="btn btn--sm btn--dark" type="button" data-open="${id}">${esc(a.open)}</button>${reply}`) + typed;
    if (a.signin) return `<div class="more"><p>${esc(a.signin)}</p></div>${acts('<button class="btn btn--sm" type="button">Open claude.ai</button>')}${form("The code claude.ai shows you", "Paste the code", "Sign in")}`;
    if (a.read) return `<div class="more"><ol>${a.read.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>${form("Your reply", "Reply", "Send")}`;
    const on = st.picks[id] || [];
    const inner = a.steps
      ? `<ol>${a.steps.map((x) => `<li>${x}</li>`).join("")}</ol>`
      : a.mail
        ? `<div class="mail"><small>${esc(MAIL.to)}</small><b>${esc(MAIL.subject)}</b><p>${esc(MAIL.body)}</p></div>`
        : `<div class="poll poll--multi">${a.picks.map(([t, d], i) => `<button class="poll-opt${on.includes(i) ? " is-on" : ""}" type="button" aria-pressed="${on.includes(i)}" data-pick="${i}" data-id="${id}"><span><b>${esc(t)}</b><small>${esc(d)}</small></span></button>`).join("")}</div>`;
    const go = a.picks ? `<button class="btn btn--sm btn--dark" type="button" data-id="${id}" data-say="${on.length} picked"${on.length ? "" : " disabled"}>Send ${on.length ? `${on.length} pick${on.length > 1 ? "s" : ""}` : "your picks"}</button>` : btn(id, a.done, "btn--dark");
    return `<div class="more">${inner}</div>${acts(go + reply)}${typed}`;
  };
  const words = (a) => a.html || esc(a.q);
  const chip = (r) => (r.live ? '<span class="chip chip--live"><i class="pulse"></i>Live</span>' : r.done ? `<span class="chip chip--done">${I("check")}Done</span>` : r.ask ? '<span class="chip chip--sun">Needs you</span>' : '<span class="chip">Idle</span>');
  const av = (r) => `<span class="av av--sm" style="--hue:${r.a[0]};--tint:${r.a[1]}">${r.a === P ? '<span class="em">🦆</span>' : r.a[2]}${r.live ? '<i class="on"></i>' : ""}</span>`;
  const plain = (r, small = esc(r.w), boxed = false) => `<a class="act-row${r.ask ? " act-row--unread" : r.live ? "" : " act-row--read"}" href="#${r.id}">${av(r)}<span><b>${esc(r.t)}</b><small>${small}</small></span>${boxed ? "" : chip(r)}<time>${r.at}</time></a>`;
  const row = (r) => {
    if (st.said[r.id]) return plain({ ...r, ask: null, live: true, at: "now" }, `<span class="said">You: ${esc(st.said[r.id])}</span> (mock, not sent)`);
    if (!r.ask || st.look === "today") return plain(r);
    // The row as it is today, less its "Needs you": the box says it, and says what.
    return `${plain(r, undefined, true)}<div class="ask row-box"><p class="row-q">${words(r.ask)}</p>${controls(r, st.open[r.id])}</div>`;
  };
  const draw = () => {
    document.getElementById("rows").innerHTML = ROWS.map((r) => `<div data-row="${r.id}">${row(r)}</div>`).join("");
    document.querySelectorAll("[data-look]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.look === st.look)));
  };
  const say = (id, v) => { st.said[id] = v; draw(); };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button, a");
    if (!b) return;
    const d = b.dataset;
    if (d.look) Object.assign(st, { look: d.look, open: {}, reply: {} });
    else if (d.reset !== undefined) Object.assign(st, { open: {}, reply: {}, said: {}, picks: {} });
    else if (d.say) return say(d.id, d.say);
    else if (d.open) st.open[d.open] = true;
    else if (d.reply) st.reply[d.reply] = true;
    else if (d.pick) { const on = st.picks[d.id] || []; const i = +d.pick; st.picks[d.id] = on.includes(i) ? on.filter((x) => x !== i) : [...on, i]; }
    else { if (b.matches("a")) e.preventDefault(); return; }
    draw();
    if (d.reply) document.querySelector(`[data-row="${d.reply}"] input`)?.focus();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = e.target.querySelector("input").value.trim();
    // A sign-in code is never shown back.
    if (v) say(e.target.dataset.id, ROWS.find((r) => r.id === e.target.dataset.id)?.ask?.signin ? "Signed in" : v);
  });
  draw();
}
