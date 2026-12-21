{
  // Sample people, threads and a group. What someone else writes for your agents (`ITEMS`) is held until you send or reject
  // each, one at a time or several at once. What you and your own agents write (`MINE`) goes as today.
  const P = { ana: { name: "Ana", hue: "#2f7fd8", tint: "#e6f0fb", l: "A" }, ben: { name: "Ben", hue: "#c2410c", tint: "#fdebe1", l: "B" } };
  const AGENT = { hue: "#6a4fd1", tint: "#eeeafb", l: "C" };
  const ME = { hue: "#121821", tint: "#e9ecf0", l: "H" };
  const PLACES = {
    kittiwake: { kind: "thread", name: "kittiwake 2", title: "Fix the CSV importer" },
    importer: { kind: "group", name: "Importer", threads: ["kittiwake 2", "osprey 4", "finch 1"] },
    osprey: { kind: "thread", name: "osprey 4", title: "Move uploads to S3" },
  };
  const ITEMS = [
    { id: "t1", place: "kittiwake", who: "ana", at: "14:02", text: "Run the fix on the March export too: march.csv, in the group files." },
    { id: "t2", place: "kittiwake", who: "ana", at: "14:05", text: "Skip rows with an empty SKU instead of failing the whole file." },
    { id: "t3", place: "kittiwake", who: "ana", at: "14:09", text: "Then push to main once the tests pass." },
    { id: "g1", place: "importer", who: "ana", kind: "Broadcast", at: "13:40", text: "Schema freeze until Friday: no migrations on orders." },
    { id: "g2", place: "importer", who: "ana", by: "owl 3", kind: "Result", at: "13:52", text: "Orders table on v4. Run make migrate before testing." },
    { id: "g3", place: "importer", who: "ana", kind: "Poll", at: "13:58", text: "Which date format for exports?", opts: ["ISO 8601", "MM/DD/YYYY"] },
    { id: "g4", place: "importer", who: "ana", kind: "Brief", at: "14:10", text: "Ship the importer by Friday. Keep the old CSV columns.", add: "Every export uses UTC." },
    { id: "o1", place: "osprey", who: "ben", at: "12:31", text: "Staging moved to staging2.example.dev." },
  ];
  const MINE = [
    { at: "13:31", agent: "osprey 4", text: "Uploads retry 3 times before asking." },
    { at: "13:47", agent: "kittiwake 2", text: "Quoted commas load now: 412 of 412 sample rows." },
  ];
  const NOW = "14:12";

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const av = (c, sm = true) => `<span class="av${sm ? " av--sm" : ""}" style="--hue:${c.hue};--tint:${c.tint}">${c.l}</span>`;
  const btn = (label, data, cls = "") => `<button class="btn btn--sm ${cls}" type="button" ${data}>${label}</button>`;
  const VIEWS = ["thread", "group", "held"];
  const asked = new URLSearchParams(location.search).get("view") || location.hash.slice(1);
  // `?pick=t1,g2` starts with those picked in Held; `?sent=t1&rejected=t3`, with those sent or rejected.
  const list = (k) => (new URLSearchParams(location.search).get(k) || "").split(",").filter(Boolean);
  const st = { view: VIEWS.includes(asked) ? asked : "thread", status: {}, when: {}, sel: new Set(list("pick")), undo: null };
  for (const k of ["sent", "rejected"]) for (const id of list(k)) Object.assign(st.status, { [id]: k }) && Object.assign(st.when, { [id]: "14:12" });
  const status = (id) => st.status[id] || "held";
  const item = (id) => ITEMS.find((x) => x.id === id);
  const held = (place) => ITEMS.filter((x) => (!place || x.place === place) && status(x.id) === "held");
  const ids = (xs) => xs.map((x) => x.id).join(",");
  const face = (x) => (x.by ? av({ ...P[x.who], l: "C" }) : av(P[x.who]));
  const who = (x) => (x.by ? `<b>${esc(x.by)}</b><span>${P[x.who].name}</span>` : `<b>${P[x.who].name}</b>`);
  const batch = (xs, send = "Send", cls = "") =>
    xs.length > 1 ? `<div class="acts ${cls}">${btn(`${I("send")}${send} ${xs.length}`, `data-batch="send" data-ids="${ids(xs)}"`, "btn--dark")}${btn(`Reject ${xs.length}`, `data-batch="reject" data-ids="${ids(xs)}"`, "btn--line")}</div>` : "";
  const done = (x, to) => {
    const s = status(x.id);
    return `<p class="held-done${s === "sent" ? " is-sent" : ""}">${s === "sent" ? `${I("check")}Sent${to ? ` to ${esc(to)}` : ""}` : `${I("x")}Rejected`} · ${st.when[x.id]}</p>`;
  };

  /* ---------- a thread: Ana's messages, under her name, each held ---------- */
  const threadView = () => {
    const pl = PLACES.kittiwake;
    const xs = ITEMS.filter((x) => x.place === "kittiwake");
    const msg = (x) => {
      const s = status(x.id);
      const under =
        s === "held"
          ? `<div class="person-held"><p>${I("hand")}Held</p><div class="person-acts">${btn(`${I("send")}Send to ${pl.name}`, `data-act="send" data-id="${x.id}"`, "btn--dark")}${btn("Reject", `data-act="reject" data-id="${x.id}"`, "btn--line")}</div></div>`
          : done(x, pl.name);
      return `<div class="subx-msg${s === "held" ? " is-held" : s === "rejected" ? " is-rejected" : ""}">${av(P[x.who])}<div class="subx-bub"><b class="who">${P[x.who].name} <time>${x.at}</time></b><p class="plain">${esc(x.text)}</p>${under}</div></div>`;
    };
    return `<section class="card mk-thread">
<header class="mk-head">${av(AGENT, false)}<div><h1>${esc(pl.title)}</h1><small>Claude ${esc(pl.name)} · brick</small></div></header>
<div class="convo">
<div class="subx-msg">${av(AGENT)}<div class="subx-bub"><b class="who">${esc(pl.name)} <time>13:47</time></b><p class="plain">Quoted commas load now: 412 of 412 sample rows.</p></div></div>
<div class="person-card">
<div class="held-head">${av(P.ana)}<b>Ana</b>${batch(held("kittiwake"))}</div>
${xs.map(msg).join("")}
<div class="cmt-in">${av(ME)}<span>Reply to Ana</span></div>
</div>
</div>
</section>`;
  };

  /* ---------- a group: what Ana and her agents post, held for your threads in the group ---------- */
  const groupView = () => {
    const g = PLACES.importer;
    const xs = ITEMS.filter((x) => x.place === "importer");
    const h = xs.filter((x) => status(x.id) === "held");
    const body = (x) => `<p>${esc(x.text)}</p>${x.opts ? `<div class="opts">${x.opts.map((o) => `<span>${esc(o)}</span>`).join("")}</div>` : ""}${x.add ? `<p class="add">+ ${esc(x.add)}</p>` : ""}`;
    const row = (x) => `<div class="hitem">${face(x)}<div><div class="who">${who(x)}<span class="chip">${x.kind}</span><time>${x.at}</time></div>${body(x)}<div class="acts">${btn(`${I("send")}Send`, `data-act="send" data-id="${x.id}"`, "btn--dark")}${btn("Reject", `data-act="reject" data-id="${x.id}"`, "btn--line")}</div></div></div>`;
    // The group's latest: your own lines as they came, and theirs once you sent or rejected each.
    const latest = [
      ...MINE.map((m) => ({ at: m.at, html: `<div class="hitem">${av(AGENT)}<div><div class="who"><b>${esc(m.agent)}</b><span class="chip">Result</span><time>${m.at}</time></div><p>${esc(m.text)}</p></div></div>` })),
      ...xs.filter((x) => status(x.id) !== "held").map((x) => ({ at: x.at, html: `<div class="hitem${status(x.id) === "rejected" ? " is-rejected" : ""}">${face(x)}<div><div class="who">${who(x)}<span class="chip">${x.kind}</span><time>${x.at}</time></div>${body(x)}${done(x)}</div></div>` })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    return `<header class="card mk-head"><span class="gi">${I("group")}</span><h1>${g.name}</h1><span class="avs">${av(ME)}${av(P.ana)}</span></header>
${h.length ? `<section class="card rail-card held-card"><h3 class="rail-h"><span>Held</span>${batch(h)}</h3><p class="reach">To ${g.threads.slice(0, -1).join(", ")} and ${g.threads.at(-1)}.</p>${h.map(row).join("")}</section>` : ""}
<section class="card rail-card"><h3 class="rail-h">Latest</h3>${latest.map((l) => l.html).join("")}</section>`;
  };

  /* ---------- Held: everything held for your agents, to send or reject several at once ---------- */
  const heldView = () => {
    const all = held();
    if (!all.length) return `<section class="card hl"><h2 class="hl-h">Held</h2><p class="hl-empty">Nothing held.</p></section>`;
    const places = [...new Set(all.map((x) => x.place))];
    const every = (xs) => xs.every((x) => st.sel.has(x.id));
    const row = (x) => `<label class="hl-row"><input type="checkbox" data-check="${x.id}"${st.sel.has(x.id) ? " checked" : ""}>${face(x)}<span class="who">${who(x)}${x.kind ? `<span class="chip">${x.kind}</span>` : ""}<time>${x.at}</time></span><p>${esc(x.text)}</p></label>`;
    const sec = (p) => {
      const xs = all.filter((x) => x.place === p);
      const pl = PLACES[p];
      return `<div class="hl-sec"><label class="hl-place"><input type="checkbox" data-check-place="${p}"${every(xs) ? " checked" : ""}>${I(pl.kind === "group" ? "group" : "comment")}<b>${esc(pl.name)}</b><span>${pl.kind === "group" ? `${pl.threads.length} threads` : esc(pl.title)}</span></label>${xs.map(row).join("")}</div>`;
    };
    const picked = all.filter((x) => st.sel.has(x.id));
    return `<section class="card hl"><label class="hl-h"><input type="checkbox" data-check-all${every(all) ? " checked" : ""}><span>Held</span><span class="n">${all.length}</span></label>${places.map(sec).join("")}</section>
${picked.length ? `<div class="hl-go">${btn(`${I("send")}Send ${picked.length}`, `data-batch="send" data-ids="${ids(picked)}"`, "btn--dark")}${btn(`Reject ${picked.length}`, `data-batch="reject" data-ids="${ids(picked)}"`, "btn--line")}</div>` : ""}`;
  };

  /* ---------- what a button does, with Undo ---------- */
  let timer = 0;
  const toast = (text) => {
    const t = document.getElementById("toast");
    t.innerHTML = `${esc(text)}<button class="toast-act" type="button" data-undo>Undo</button>`;
    t.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (t.hidden = true), 6000);
  };
  const said = (xs, what) => {
    const n = xs.length;
    if (what === "reject") return n > 1 ? `Rejected ${n}.` : "Rejected.";
    const places = [...new Set(xs.map((x) => x.place))];
    if (places.length > 1) return `Sent ${n}.`;
    const pl = PLACES[places[0]];
    const to = pl.kind === "group" ? `${pl.threads.length} threads in ${pl.name}` : pl.name;
    return `Sent ${n > 1 ? `${n} ` : ""}to ${to}.`;
  };
  const act = (list, what) => {
    const xs = list.map(item).filter((x) => x && status(x.id) === "held");
    if (!xs.length) return;
    st.undo = xs.map((x) => x.id);
    for (const x of xs) {
      st.status[x.id] = what === "send" ? "sent" : "rejected";
      st.when[x.id] = NOW;
      st.sel.delete(x.id);
    }
    toast(said(xs, what));
    draw();
  };
  const draw = () => {
    document.body.dataset.view = st.view;
    document.getElementById("page").innerHTML = st.view === "group" ? groupView() : st.view === "held" ? heldView() : threadView();
    document.querySelectorAll("[data-view]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === st.view)));
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.view) {
      st.view = d.view;
      history.replaceState(null, "", `#${d.view}`);
    } else if (d.reset !== undefined) Object.assign(st, { status: {}, when: {}, sel: new Set(), undo: null });
    else if (d.act) return act([d.id], d.act);
    else if (d.batch) return act(d.ids.split(","), d.batch);
    else if (d.undo !== undefined) {
      for (const id of st.undo || []) delete st.status[id];
      st.undo = null;
      document.getElementById("toast").hidden = true;
    } else return;
    draw();
  });
  document.addEventListener("change", (e) => {
    const c = e.target;
    const set = (xs, on) => xs.forEach((x) => (on ? st.sel.add(x.id) : st.sel.delete(x.id)));
    if (c.dataset.check) set([item(c.dataset.check)], c.checked);
    else if (c.dataset.checkPlace) set(held(c.dataset.checkPlace), c.checked);
    else if (c.dataset.checkAll !== undefined) set(held(), c.checked);
    else return;
    draw();
  });
  draw();
}
