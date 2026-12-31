{
  const NAME = "Claude heron";
  const HUE = "--hue: #6a4fd1; --tint: #eeeafb;";
  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const SERIES = [
    { name: "Phone", color: "#2a78d6", values: [310, 295, 322, 340, 512, 640, 590] },
    { name: "Computer", color: "#eb6834", values: [180, 176, 190, 185, 210, 240, 233] },
  ];
  const CHART = "Carts left behind, by day";
  // What a comment can be on, by the name its quotes go under.
  const THINGS = {
    spec: { name: "Saved carts, v2", ext: "MD", size: "4 KB", meta: "4 KB, 1 of 3" },
    page: { name: "Cart page", ext: "HTML", size: "9 KB", meta: "9 KB, 2 of 3" },
    picture: { name: "Cart on a phone, two ways", meta: "160 KB, 3 of 3" },
    chart: { name: CHART },
    reply: { name: `${NAME}, 18:09` },
  };
  const VIEW = { file: "spec", page: "page", picture: "picture" };

  const SPEC = `<div class="md" data-text="spec"><h3>Saved carts, v2</h3>
<p>A cart belongs to the shopper, not to the browser. Someone who fills one on a phone finds the same cart on a computer.</p>
<h4>What's kept</h4>
<ul>
<li>A <code>signed_in</code> cart is kept on the server, one for each account.</li>
<li>A <code>guest</code> cart stays in the browser, as today. Signing in moves the cart to the account.</li>
<li>Prices aren't kept. <code>src/cart/price.ts</code> looks them up each time the cart opens, so nobody sees last month's price.</li>
</ul>
<h4>Two carts become one</h4>
<p>A shopper can have one cart on a phone and another in the browser they sign in on. The server joins the two: each plant once, with the larger of the two amounts.</p>
<div class="md-code"><pre class="is-wrap"><code>{
  "cart": "c_8h2k",
  "keep_days": 30,
  "lines": [
    { "plant": "monstera-m", "amount": 1 },
    { "plant": "pot-terra-20", "amount": 2 }
  ]
}</code></pre><span class="md-code-acts"><button class="md-code-btn" type="button" title="Copy" aria-label="Copy"><svg class="i"><use href="#i-copy"></use></svg></button></span></div>
<p>The server counts the 30 days from the last change to the cart. A visit with no change doesn't start the count again, so <code>last_seen</code> isn't part of the rule.</p>
<p>A plant that sells out stays in the cart, greyed and with no price. When the plant is back within the 30 days, so is the line. After that the line goes, and the shopper isn't told.</p>
<p><strong>Checkout stays as today.</strong> The cart hands over the lines when the shopper presses the button, and checkout reads prices and stock again. An old cart can't sell a plant at an old price.</p>
<h4>What the shopper sees</h4>
<div class="md-tbl"><table class="mini-tbl"><thead><tr><th>Case</th><th>In the cart</th><th>At checkout</th></tr></thead><tbody><tr><td>Sold out</td><td>Greyed, "Back soon"</td><td>Left out</td></tr><tr><td>Price went up</td><td>New price, the old one struck out</td><td>New price</td></tr><tr><td>31 days without a change</td><td>An empty cart</td><td>Nothing to buy</td></tr></tbody></table></div></div>`;
  const REPLY = `<div class="md md-rest" data-text="reply"><p>Most carts are left behind on phones, at the weekend. People fill one on the sofa and pick up at a computer later, where the cart is empty today. With this spec the cart follows the account for 30 days.</p>
<p>I left out reminder emails. They'd need a consent box at sign-up, and the work would double. Guests keep what they have now, a cart in one browser.</p></div>`;
  // The words selected when a screen opens, so Comment is there to press.
  const PICKED = {
    spec: ["A visit with no change doesn't", "the shopper isn't told."],
    reply: ["I left out reminder emails.", "the work would double."],
  };

  const $ = (sel, at = document) => at.querySelector(sel);
  const $$ = (sel, at = document) => [...at.querySelectorAll(sel)];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const face = (cls = "") => `<span class="av ${cls} av--pic" style="${HUE}"><img alt="" draggable="false" src="${FACE}"></span>`;
  const clamp = (n, a, z) => Math.max(a, Math.min(n, z));
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const COARSE = matchMedia("(pointer: coarse)");
  const NARROW = matchMedia("(max-width: 640px)");

  // list: the comments not sent yet, on whatever they're on. open: the one whose box is open. on: which visuals take
  // clicks as comments. lit: a sent comment you went back to, shown a moment.
  let st;
  let uid = 0;
  const fresh = () => ({ at: null, view: null, list: [], open: null, had: false, on: { picture: true }, lit: null, hot: null });
  const now = () => st.list.find((c) => c.id === st.open);
  const said = () => st.list.filter((c) => c.text.trim());
  // What's waiting to go: not a new one still being written.
  const waiting = () => said().filter((c) => c.id !== st.open || st.had);

  /* ---------- words: where they are, and shading them ---------- */

  const segsOf = (root) => {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const segs = [];
    let at = 0;
    for (let n; (n = w.nextNode()); at += n.data.length) segs.push({ n, at });
    return { segs, text: segs.map((s) => s.n.data).join("") };
  };
  const BLOCK = "p, li, h3, h4, td, th, pre";
  // The words from `a` to `z`, a line for each block they're in.
  const wordsOf = (root, a, z) => {
    const lines = [];
    let was = null;
    for (const s of segsOf(root).segs) {
      const t = s.n.data.slice(Math.max(0, a - s.at), Math.max(0, z - s.at));
      const b = s.n.parentElement.closest(BLOCK);
      if (!t || !b) continue;
      if (b === was) lines.push(lines.pop() + t);
      else lines.push(t);
      was = b;
    }
    return lines.map((l) => l.trim()).filter(Boolean).join("\n");
  };
  const selected = () => {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const el = (n) => (n.nodeType === 1 ? n : n.parentElement);
    const root = el(r.commonAncestorContainer)?.closest("[data-text]");
    if (!root) return null;
    let a = -1;
    let z = -1;
    const { segs, text } = segsOf(root);
    for (const s of segs) {
      if (!r.intersectsNode(s.n)) continue;
      const from = s.n === r.startContainer ? r.startOffset : 0;
      const to = s.n === r.endContainer ? r.endOffset : s.n.data.length;
      if (to <= from) continue;
      if (a < 0) a = s.at + from;
      z = s.at + to;
    }
    while (a < z && /\s/.test(text[a])) a++;
    while (z > a && /\s/.test(text[z - 1])) z--;
    // Whole words: a drag seldom starts and ends right between two.
    while (a > 0 && /\w\w/.test(text.slice(a - 1, a + 1))) a--;
    while (z < text.length && /\w\w/.test(text.slice(z - 1, z + 1))) z++;
    return a >= 0 && z > a ? { root, a, z, rect: r.getBoundingClientRect() } : null;
  };
  const select = (key) => {
    const root = $(`[data-text="${key}"]`);
    const { segs, text } = segsOf(root);
    const a = text.indexOf(PICKED[key][0]);
    const z = text.indexOf(PICKED[key][1]) + PICKED[key][1].length;
    const spot = (i, end) => segs.find((s) => (end ? i <= s.at + s.n.data.length : i < s.at + s.n.data.length));
    const [from, to] = [spot(a), spot(z, true)];
    getSelection().setBaseAndExtent(from.n, a - from.at, to.n, z - to.at);
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const box = root.closest(".viewer-body");
    const mid = box ? box.getBoundingClientRect() : { top: 53, height: innerHeight - 53 };
    (box || window).scrollBy({ top: r.top + r.height / 2 - (mid.top + mid.height / 2), behavior: "instant" });
    offer();
  };
  const shade = () => {
    for (const h of $$(".hl")) {
      const p = h.parentNode;
      h.replaceWith(...h.childNodes);
      p.normalize();
    }
    for (const c of st.lit ? [...st.list, st.lit] : st.list) {
      const root = c.a != null && $(`[data-text="${c.on}"]`);
      if (!root) continue;
      const parts = segsOf(root).segs.filter((s) => s.at < c.z && s.at + s.n.data.length > c.a && s.n.data.trim());
      for (const [i, s] of [...parts.entries()].reverse()) {
        const from = Math.max(c.a, s.at) - s.at;
        const to = Math.min(c.z, s.at + s.n.data.length) - s.at;
        const mid = s.n.splitText(from);
        mid.splitText(to - from);
        const h = document.createElement("span");
        h.className = `hl${c.id === st.open ? " is-open" : ""}${c === st.lit ? " is-flash" : ""}`;
        h.dataset.c = c.id;
        if (i === parts.length - 1 && c !== st.lit) h.dataset.n = st.list.indexOf(c) + 1;
        mid.replaceWith(h);
        h.append(mid);
      }
    }
  };

  /* ---------- Comment, over a selection ---------- */

  let pressed = false;
  const hideTb = () => $(".nb-tb")?.remove();
  function offer() {
    const s = selected();
    if (!s || (st.open && $(".mk-pop textarea") === document.activeElement)) return hideTb();
    let tb = $(".nb-tb");
    if (!tb) {
      $("#pops").insertAdjacentHTML("beforeend", `<div class="nb-tb" role="toolbar"><button type="button" data-comment>${I("comment")}Comment</button></div>`);
      tb = $(".nb-tb");
    }
    // A phone has its own menu over a selection, so there Comment is at the foot of the screen.
    const foot = COARSE.matches || NARROW.matches;
    tb.classList.toggle("is-foot", foot);
    if (foot) return void tb.removeAttribute("style");
    const box = s.root.closest(".viewer-body")?.getBoundingClientRect();
    const top = Math.max((box ? box.top : 53) + 8, s.rect.top - tb.offsetHeight - 8);
    tb.style.left = `${clamp(s.rect.left + s.rect.width / 2 - tb.offsetWidth / 2, 8, innerWidth - tb.offsetWidth - 8)}px`;
    tb.style.top = `${top}px`;
  }
  const commentWords = () => {
    const s = selected();
    if (!s) return;
    const quote = wordsOf(s.root, s.a, s.z);
    hideTb();
    getSelection().removeAllRanges();
    add({ on: s.root.dataset.text, a: s.a, z: s.z, quote });
  };

  /* ---------- Comment, on a visual ---------- */

  // The chart's points, in its picture's own units (628 by 239).
  const px = (i) => 31 + i * 83;
  const py = (v) => 215 - (v / 800) * 193;
  const stageOf = (on) => $(`.vz[data-on="${on}"]`);
  const host = (stage) => $("[data-shop]", stage)?.shadowRoot;
  const inStage = (stage, r) => {
    const s = stage.getBoundingClientRect();
    return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
  };
  const partOf = (stage, name) => $$("[data-pick]", host(stage)).find((e) => e.dataset.pick === name);
  // Where a comment is on its visual, in the visual's pixels now.
  const spotOf = (stage, c) => {
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    if (c.part) return inStage(stage, partOf(stage, c.part).getBoundingClientRect());
    if (c.point) return { x: (px(c.point[1]) / 628) * W, y: (py(SERIES[c.point[0]].values[c.point[1]]) / 239) * H, w: 0, h: 0 };
    return { x: c.f[0] * W, y: c.f[1] * H, w: (c.f[2] || 0) * W, h: (c.f[3] || 0) * H };
  };
  const pointName = ([s, i]) => `${SERIES[s].name}, ${DAYS[i]}: ${SERIES[s].values[i]}`;
  // What's under the pointer: the smallest part of the page, or the chart's nearest point.
  const under = (stage, x, y) => {
    if (stage.dataset.on === "page") {
      const hit = $$("[data-pick]", host(stage)).map((e) => ({ e, r: inStage(stage, e.getBoundingClientRect()) })).filter(({ r }) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
      const best = hit.sort((p, q) => p.r.w * p.r.h - q.r.w * q.r.h)[0];
      return best ? { part: best.e.dataset.pick, name: best.e.dataset.pick } : null;
    }
    if (stage.dataset.on === "chart") {
      let best = null;
      SERIES.forEach((s, k) => s.values.forEach((_, i) => {
        const p = spotOf(stage, { point: [k, i] });
        const d = Math.hypot(p.x - x, p.y - y);
        if (!best || d < best.d) best = { d, point: [k, i] };
      }));
      return { point: best.point, name: pointName(best.point) };
    }
    return null;
  };
  const put = (o) => `left:${o.x}px;top:${o.y}px${o.w ? `;width:${o.w}px;height:${o.h}px` : ""}`;
  const pinAt = (stage, c, o) => {
    if (c.point) return { x: o.x, y: o.y - 26 };
    return { x: clamp(o.x, 14, stage.clientWidth - 14), y: clamp(o.y, 14, stage.clientHeight - 14) };
  };
  const marksOn = () => {
    for (const stage of $$(".vz")) {
      const on = stage.dataset.on;
      const layer = $(".vz-layer", stage);
      layer.classList.toggle("is-on", !!st.on[on]);
      const out = [];
      const hot = st.on[on] && st.hot?.on === on ? st.hot : null;
      if (hot) {
        const o = spotOf(stage, hot);
        out.push(`<i class="vz-r is-hot${hot.point ? " is-dot" : ""}" style="${put(o)}"></i>`);
        if (hot.point) out.push(`<span class="vz-n" style="${put({ x: clamp(o.x, 70, stage.clientWidth - 70), y: o.y })}">${esc(hot.name)}</span>`);
      }
      for (const c of st.lit ? [...st.list, st.lit] : st.list) {
        if (c.on !== on || c.a != null) continue;
        const o = spotOf(stage, c);
        const lit = c === st.lit;
        if (o.w || c.point) out.push(`<i class="vz-r${c.point ? " is-dot" : ""}${lit ? " is-flash" : ""}" data-c="${c.id}" style="${put(o)}"></i>`);
        const p = pinAt(stage, c, o);
        const n = st.list.indexOf(c) + 1;
        if (!lit) out.push(`<button class="mark${c.id === st.open ? " is-open" : ""}" type="button" data-c="${c.id}" aria-label="Comment ${n}" style="left:${p.x}px;top:${p.y}px">${n}</button>`);
        else if (!o.w && !c.point) out.push(`<i class="vz-r is-dot is-flash" style="${put(o)}"></i>`);
      }
      layer.innerHTML = out.join("");
    }
    for (const b of $$("[data-on-off]")) b.setAttribute("aria-pressed", !!st.on[b.dataset.onOff]);
  };
  // A click takes the part, the point or the spot under it; a drag with a mouse, an area.
  let drag = null;
  const at = (stage, e) => {
    const r = stage.getBoundingClientRect();
    return [clamp(e.clientX - r.left, 0, r.width), clamp(e.clientY - r.top, 0, r.height)];
  };
  const area = (stage, d) => {
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    return { on: stage.dataset.on, f: [Math.min(d.x, d.tx) / W, Math.min(d.y, d.ty) / H, Math.abs(d.tx - d.x) / W, Math.abs(d.ty - d.y) / H], name: "this area" };
  };
  document.addEventListener("pointermove", (e) => {
    const stage = e.target.closest?.(".vz-layer.is-on")?.parentNode;
    if (drag) {
      [drag.tx, drag.ty] = at(drag.stage, e);
      if (drag.wide || Math.hypot(drag.tx - drag.x, drag.ty - drag.y) > 7) {
        drag.wide = true;
        st.hot = area(drag.stage, drag);
        marksOn();
      }
      return;
    }
    const over = stage && e.pointerType === "mouse" && !e.target.closest(".mark") ? under(stage, ...at(stage, e)) : null;
    const hot = over ? { ...over, on: stage.dataset.on } : null;
    if (JSON.stringify(hot) === JSON.stringify(st.hot)) return;
    st.hot = hot;
    marksOn();
  });
  document.addEventListener("pointerdown", (e) => {
    const stage = e.target.closest(".vz-layer.is-on")?.parentNode;
    if (!stage || e.button || e.target.closest(".mark")) return;
    const [x, y] = at(stage, e);
    if (e.pointerType === "mouse" && stage.dataset.on !== "chart") {
      drag = { stage, x, y, tx: x, ty: y, wide: false };
      e.preventDefault();
    }
  });
  document.addEventListener("pointerup", (e) => {
    const d = drag;
    drag = null;
    if (!d?.wide) return;
    st.hot = null;
    skip = true; // the click that follows isn't one
    setTimeout(() => (skip = false), 0);
    const c = area(d.stage, d);
    if (c.f[2] * d.stage.clientWidth > 12 && c.f[3] * d.stage.clientHeight > 12) add(c);
    else marksOn();
  });
  document.addEventListener("pointercancel", () => (drag = null));
  let skip = false;
  const commentAt = (stage, e) => {
    const [x, y] = at(stage, e);
    const u = under(stage, x, y);
    if (!u && stage.dataset.on !== "picture") return;
    st.hot = null;
    add({ on: stage.dataset.on, ...(u || { f: [x / stage.clientWidth, y / stage.clientHeight], name: "this spot" }) });
  };

  /* ---------- the box ---------- */

  function add(c) {
    shut();
    c.id = ++uid;
    c.text = "";
    st.list.push(c);
    Object.assign(st, { open: c.id, had: false });
    sync();
  }
  // Closed with nothing written, a comment goes.
  function shut() {
    const c = now();
    if (c && !c.text.trim()) st.list = st.list.filter((x) => x !== c);
    st.open = null;
  }
  const remember = (c) => {
    const stage = c.a == null && stageOf(c.on);
    if (stage) c.snap = { W: stage.clientWidth, H: stage.clientHeight, ...spotOf(stage, c) };
  };
  let boxOf = null;
  const drawPop = () => {
    const c = now();
    if (boxOf === (c?.id ?? null) && (!c || $(".mk-pop"))) return place();
    $(".mk-pop")?.remove();
    boxOf = c?.id ?? null;
    if (!c) return;
    $("#pops").insertAdjacentHTML("beforeend", `<form class="cmt-form mark-pop mk-pop"><div class="cmt-in"><div class="text-box"><textarea rows="1" aria-label="Comment" placeholder="${esc(c.name ? `Comment on ${c.name}…` : "Comment…")}">${esc(c.text)}</textarea><div class="text-acts">${st.had ? '<button class="btn btn--line" type="button" data-remove>Remove</button>' : ""}<button class="btn btn--dark reply-send send-to-agent" type="submit"><span>${st.had ? "Save" : "Add"}</span></button></div></div><button class="icon-btn cmt-x" type="button" data-shut aria-label="Close" title="Close">${I("x")}</button></div></form>`);
    grow($(".mk-pop textarea"));
    place();
    $(".mk-pop textarea").focus({ preventScroll: true });
  };
  function place() {
    const el = $(".mk-pop");
    const c = now();
    if (!el || !c) return;
    const v = visualViewport;
    const [top0, end] = [Math.max(53, v?.offsetTop || 0) + 8, (v ? v.offsetTop + v.height : innerHeight) - 8];
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    let x;
    let y;
    // Under the words, the part or the area, never over them; beside a spot or a point.
    const rs = $$(`.hl[data-c="${c.id}"], .vz-r[data-c="${c.id}"]:not(.is-dot)`).map((e) => e.getBoundingClientRect());
    if (rs.length) {
      const [t, b, l] = [Math.min(...rs.map((r) => r.top)), Math.max(...rs.map((r) => r.bottom)), Math.min(...rs.map((r) => r.left))];
      x = l;
      y = b + 10 + h <= end ? b + 10 : t - 10 - h >= top0 ? t - 10 - h : end - h;
    } else {
      const pin = $(`.mark[data-c="${c.id}"]`);
      if (!pin) return;
      const r = pin.getBoundingClientRect();
      if (r.right + 10 + w <= innerWidth - 8) [x, y] = [r.right + 10, r.top - 10];
      else if (r.left - 10 - w >= 8) [x, y] = [r.left - 10 - w, r.top - 10];
      else [x, y] = [r.left + r.width / 2 - w / 2, r.bottom + 10 + h <= end ? r.bottom + 10 : r.top - 10 - h];
    }
    el.style.left = `${clamp(x, 8, innerWidth - w - 8)}px`;
    el.style.top = `${clamp(y, top0, end - h)}px`;
  }
  const grow = (t) => {
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight}px`;
  };
  const save = (all) => {
    const c = now();
    if (!c?.text.trim()) return;
    remember(c);
    st.open = null;
    if (all) return send();
    sync();
    // Send is next: Enter again sends.
    if (COARSE.matches) document.activeElement?.blur();
    else (st.view ? $("[data-send]") : $("#words"))?.focus({ preventScroll: true });
  };

  /* ---------- what's waiting to go ---------- */

  const chips = () => `<div class="marks-list">${st.list.map((c, i) => (waiting().includes(c) ?`<button class="marks-chip${c.id === st.open ? " is-open" : ""}" type="button" data-to="${c.id}" title="${esc(THINGS[c.on].name)}"><b>${i + 1}</b><span>${esc(c.text.trim())}</span></button>` : "")).join("")}</div><button class="rp-quiet" type="button" data-clear>Clear</button>`;
  const drawTrays = () => {
    const n = waiting().length;
    const tray = $(".mk-tray");
    tray.hidden = !n;
    tray.style.display = n ? "" : "none";
    tray.innerHTML = n ? chips() : "";
    const bar = $(".viewer .marks-bar");
    if (!bar) return;
    bar.hidden = !n;
    bar.style.display = n ? "" : "none";
    const keep = document.activeElement?.matches("[data-send]");
    bar.innerHTML = n ? `${chips()}<button class="btn btn--dark" type="button" data-send>${I("send")}Send ${plural(n, "comment")}</button>` : "";
    if (keep) $("[data-send]")?.focus();
  };
  const sync = () => {
    shade();
    marksOn();
    drawTrays();
    drawPop();
    for (const b of $$(".mk [data-go]")) b.setAttribute("aria-pressed", b.dataset.go === st.at);
  };

  /* ---------- the message ---------- */

  const sent = [];
  const shot = (c, n) => {
    const s = c.snap;
    const most = Math.min(440, $("#convo").clientWidth - 70);
    const w = clamp(s.w + 72, Math.min(340, s.W), s.W);
    const h = clamp(s.h + 56, Math.min(130, s.H), s.H);
    const k = Math.min(1, most / w, 300 / h);
    const x = clamp(s.x + s.w / 2 - w / 2, 0, s.W - w);
    const y = clamp(s.y + s.h / 2 - h / 2, 0, s.H - h);
    const what = c.on === "page" ? '<div data-shop></div>' : '<img src="cart-phone.png" alt="">';
    return `<button class="qn-shot" type="button" data-back="${c.id}" aria-label="${esc(`${THINGS[c.on].name}: ${c.name}`)}" style="width:${w * k}px;height:${h * k}px"><span style="width:${s.W}px;height:${s.H}px;transform:scale(${k}) translate(${-x}px,${-y}px)">${what}${s.w ? `<i class="vz-r" style="${put(s)}"></i>` : `<i class="mark" style="${put(s)}">${n || ""}</i>`}</span></button>`;
  };
  const quote = (c, n) => {
    if (c.a != null) return `<button class="qn-q" type="button" data-back="${c.id}"><span>${esc(c.quote)}</span></button>`;
    if (c.point) return `<button class="qn-q" type="button" data-back="${c.id}"><span><i class="s" style="background:${SERIES[c.point[0]].color}"></i>${esc(c.name)}</span></button>`;
    return shot(c, n);
  };
  const cmt = (who, av, body, cls = "") => `<div class="cmt ${cls}" style="${HUE}">${av}<div class="cmt-wide"><div class="cmt-bub"><b>${who}</b>${body}</div><div class="cmt-meta"><time>18:${cls ? "09" : "14"}</time></div></div></div>`;
  const you = '<span class="av av--sm you" title="You">Y</span>';
  function send() {
    shut();
    const words = $("#words").value.trim();
    const list = said();
    if (!words && !list.length) return;
    const many = list.length > 1;
    const groups = [...new Set(list.map((c) => c.on))].map((on) => ({ on, items: list.filter((c) => c.on === on) }));
    // Numbered in the order they read, not the order they were written.
    let n = 0;
    const body = groups.map((g) => `<div class="qn-g"><button class="qn-h" type="button" data-open="${g.on}">${esc(THINGS[g.on].name)}</button>${g.items.map((c) => `<div class="qn-i">${quote(c, many ? ++n : 0)}<p class="qn-t">${many ? `<b>${n}</b>` : ""}<span>${esc(c.text.trim())}</span></p></div>`).join("")}</div>`).join("");
    sent.push(...list);
    st.list = [];
    $("#words").value = "";
    grow($("#words"));
    closeView();
    st.at = "reply";
    $("#convo").insertAdjacentHTML("beforeend", cmt("You", you, `${list.length ? `<div class="qn">${body}</div>` : ""}${words ? `<p class="plain">${esc(words)}</p>` : ""}`));
    fillShops();
    sync();
    $("#convo").lastElementChild.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  // Back to what a comment is on: its box, or for one that's gone, the place, lit a moment.
  let litEnds = 0;
  const goTo = (c) => {
    shut();
    const mine = st.list.includes(c);
    const view = VIEW[c.on === "spec" ? "file" : c.on];
    if (view) openView(view);
    else closeView();
    st.at = view === "spec" ? "file" : c.on;
    Object.assign(st, mine ? { open: c.id, had: true, lit: null } : { lit: c });
    sync();
    const el = c.a != null ? $(".hl.is-open, .hl.is-flash") : $(mine ? ".mark.is-open" : ".vz-r.is-flash");
    el?.scrollIntoView({ block: "center" });
    place();
    clearTimeout(litEnds);
    if (!mine) litEnds = setTimeout(() => ((st.lit = null), sync()), 1800);
  };

  /* ---------- the screens ---------- */

  const fillShops = () => {
    for (const el of $$("[data-shop]")) if (!el.shadowRoot) el.attachShadow({ mode: "open" }).innerHTML = SHOP.html();
  };
  const onOff = (on) => `<button class="btn btn--sm cmt-on" type="button" data-on-off="${on}" aria-pressed="false" aria-label="Comment">${I("comment")}<span>Comment</span></button>`;
  const openView = (view) => {
    if (st.view === view) return;
    const t = THINGS[view];
    const body = {
      spec: `<div class="viewer-body"><div class="viewer-text">${SPEC}</div></div>`,
      page: '<div class="viewer-body"><div class="vz mk-shop" data-on="page"><div data-shop></div><div class="vz-layer"></div></div></div>',
      picture: `<div class="viewer-body marks-body"><div class="marks-pic vz" data-on="picture"><img src="cart-phone.png" alt="${esc(t.name)}" draggable="false"><div class="vz-layer"></div></div></div>`,
    }[view];
    $("#over").innerHTML = `<div class="mk-over"><dialog class="viewer" open aria-label="File"><header class="viewer-h"><span class="viewer-t"><b>${esc(t.name)}</b><small>${t.meta}</small></span>${view === "spec" ? "" : onOff(view)}<button class="icon-btn" type="button" aria-label="Open in a new tab" title="Open in a new tab">${I("external")}</button><button class="icon-btn" type="button" aria-label="Download" title="Download">${I("download")}</button><button class="icon-btn" type="button" data-close aria-label="Close" title="Close">${I("x")}</button></header>${body}<div class="marks-bar"></div></dialog></div>`;
    st.view = view;
    document.documentElement.style.overflow = "hidden";
    fillShops();
    $(".viewer img")?.addEventListener("load", sync);
  };
  function closeView() {
    hideTb();
    $("#over").innerHTML = "";
    st.view = null;
    document.documentElement.style.overflow = "";
  }
  const plot = () => {
    const grid = [0, 200, 400, 600, 800].map((v) => `<g><path d="M31 ${py(v)}H529" class="or-chart-grid"></path><text x="23" y="${py(v) + 4}" text-anchor="end">${v}</text></g>`).join("");
    const days = DAYS.map((d, i) => `<text x="${px(i)}" y="233" text-anchor="${i ? "middle" : "start"}">${d}</text>`).join("");
    const lines = SERIES.map((s) => `<path d="M${s.values.map((v, i) => `${px(i)} ${py(v)}`).join(" L")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"></path>${s.values.map((v, i) => `<circle cx="${px(i)}" cy="${py(v)}" r="${i === 6 ? 4 : 2.6}" fill="${s.color}"></circle>`).join("")}<text class="or-chart-end" x="537" y="${py(s.values[6]) + 4}">${s.name} ${s.values[6]}</text>`).join("");
    return `<svg class="or-plot-svg" viewBox="0 0 628 239" role="img" aria-label="${CHART}">${grid}${days}${lines}</svg>`;
  };
  const file = (k) => `<button class="file" type="button" data-open="${k}"><span class="ext">${THINGS[k].ext}</span><span><b>${THINGS[k].name}</b><small>${THINGS[k].size}</small></span></button>`;
  const draw = () => {
    closeView();
    sent.length = 0;
    $("#app").innerHTML = `<main class="mk-thread thread-page"><article class="card post post--full" style="${HUE}"><h1 class="post-title post-title--big">Keep carts for 30 days</h1><div class="comments" id="convo">
      ${cmt("You", you, `<p class="plain">people keep losing their carts. write the spec for saved carts and mock the page, and find out who leaves them behind</p>`, "is-first")}
      ${cmt(NAME, face("av--sm"), `<div class="md"><p class="verdict"><span class="vchip vchip--done">Done</span><b>Saved carts has a spec, a page to click through and two phone layouts</b></p></div>${REPLY}<div class="msg-files">${file("spec")}${file("page")}</div><div class="cover cover--1 cover--msg"><a class="cv-p" href="#" data-open="picture"><img src="cart-phone.png" alt="${THINGS.picture.name}"></a></div><div class="rs-chart"><p class="rs-cmp-h has-cmt">${CHART}${onOff("chart")}</p><div class="or-chart"><div class="or-legend">${SERIES.map((s) => `<span><i style="border-color: ${s.color}"></i>${s.name}</span>`).join("")}</div><div class="or-chart-area vz" data-on="chart">${plot()}<div class="vz-layer"></div></div></div></div>`, "cmt-agent cmt-shaped")}
      </div><div class="comments"><form class="cmt-form" id="reply"><div class="mk-tray"></div><div class="cmt-in"><div class="text-box"><textarea rows="1" id="words" aria-label="Reply" placeholder="Reply…"></textarea><div class="text-acts"><button class="icon-btn" type="button" aria-label="Attach files" title="Attach files">${I("clip")}</button><span class="q-split"><button class="btn btn--dark q-main" type="submit" aria-label="Send"><span class="q-face">${I("arrowUp")}<span class="q-lbl">Send</span></span></button><button class="btn btn--dark q-caret" type="button" aria-label="Ways to send">${I("down")}</button></span></div></div></div></form></div></article></main>`;
  };
  const go = (to) => {
    shut();
    const view = VIEW[to];
    if (view) openView(view);
    else closeView();
    st.at = to;
    sync();
    const text = { file: "spec", reply: "reply" }[to];
    if (to === "chart") $(".rs-chart").scrollIntoView({ block: "center" });
    if (text && !st.list.some((c) => c.on === text)) select(text);
    else if (text === "reply") $('[data-text="reply"]').scrollIntoView({ block: "center" });
  };
  const start = (to) => {
    st = fresh();
    draw();
    go(to);
  };

  /* ---------- clicks and keys ---------- */

  document.addEventListener("pointerdown", (e) => {
    pressed = true;
    if (!e.target.closest(".nb-tb")) hideTb();
  });
  document.addEventListener("pointerup", () => {
    pressed = false;
    setTimeout(offer, 0);
  });
  document.addEventListener("pointercancel", () => (pressed = false));
  let soon = 0;
  document.addEventListener("selectionchange", () => {
    clearTimeout(soon);
    soon = setTimeout(() => pressed || offer(), 200);
  });
  // The words stay selected as Comment is pressed.
  document.addEventListener("mousedown", (e) => e.target.closest(".nb-tb") && e.preventDefault());
  const byId = (id) => [...st.list, ...sent].find((c) => c.id === +id);
  document.addEventListener("click", (e) => {
    const t = e.target;
    if (skip) return;
    const has = (k) => t.closest(`[data-${k}]`)?.getAttribute(`data-${k}`) ?? null;
    if (t.closest("a[href='#']")) e.preventDefault();
    if (has("comment") != null) return commentWords();
    if (t.closest(".mk-pop")) {
      if (has("shut") != null) shut(), sync();
      else if (has("remove") != null) (st.list = st.list.filter((c) => c.id !== st.open)), (st.open = null), sync();
      return;
    }
    if (has("go")) return go(has("go"));
    if (has("reset") != null) return start(st.at || "file");
    if (has("on-off")) {
      const k = has("on-off");
      shut();
      st.on[k] = !st.on[k];
      return sync();
    }
    if (has("send") != null) return send();
    if (has("clear") != null) return (st.list = []), (st.open = null), sync();
    if (has("to")) return goTo(byId(has("to")));
    if (has("back")) return goTo(byId(has("back")));
    if (has("open")) {
      const k = has("open");
      if (k === "chart" || k === "reply") return $(k === "chart" ? ".rs-chart" : '[data-text="reply"]').scrollIntoView({ block: "center", behavior: "smooth" });
      shut();
      openView(k);
      st.at = k === "spec" ? "file" : k;
      return sync();
    }
    if (has("close") != null || t.matches(".mk-over")) {
      shut();
      closeView();
      st.at = "reply";
      return sync();
    }
    const mine = t.closest(".hl[data-c], .mark[data-c]");
    if (mine && getSelection().isCollapsed) {
      const id = +mine.dataset.c;
      if (!st.list.some((c) => c.id === id)) return;
      const again = st.open === id;
      shut();
      if (!again && st.list.some((c) => c.id === id)) Object.assign(st, { open: id, had: true });
      return sync();
    }
    const layer = t.closest(".vz-layer.is-on");
    if (layer) return commentAt(layer.parentNode, e);
    if (st.open && getSelection().isCollapsed) shut(), sync();
  });
  document.addEventListener("input", (e) => {
    if (e.target.tagName !== "TEXTAREA") return;
    grow(e.target);
    if (e.target.id === "words") return;
    now().text = e.target.value;
    drawTrays();
    place();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    if (e.target.id === "reply") send();
    else save(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (st.open) return shut(), sync();
      if ($(".nb-tb")) return getSelection().removeAllRanges(), hideTb();
      const k = st.view || "chart";
      if (k !== "picture" && st.on[k]) return (st.on[k] = false), (st.hot = null), sync();
      if (st.view) return closeView(), (st.at = "reply"), sync();
    }
    if (e.key.toLowerCase() === "m" && e.shiftKey && (e.metaKey || e.ctrlKey) && selected()) return e.preventDefault(), commentWords();
    if (e.target.tagName !== "TEXTAREA" || e.key !== "Enter" || e.shiftKey || e.isComposing || COARSE.matches) return;
    e.preventDefault();
    if (e.target.id === "words") send();
    else save(e.metaKey || e.ctrlKey);
  });
  document.addEventListener("scroll", () => (place(), $(".nb-tb") && offer()), true);
  addEventListener("resize", () => sync());
  visualViewport?.addEventListener("resize", place);
  visualViewport?.addEventListener("scroll", place);

  const first = new URLSearchParams(location.search).get("at");
  start(first in { file: 1, reply: 1, page: 1, chart: 1, picture: 1 } ? first : "file");
  // Set again once the fonts are in: the words have moved.
  document.fonts?.ready.then(() => !st.list.length && ["file", "reply"].includes(st.at) && select(st.at === "file" ? "spec" : "reply"));
}
