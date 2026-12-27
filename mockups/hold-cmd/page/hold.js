{
  const root = document.getElementById("root");
  const layer = document.querySelector(".hk");
  const at = new URLSearchParams(location.hash.slice(1));
  const S = { screen: at.get("screen") || "workbench", held: at.get("held") !== "0" };
  if (at.get("theme")) document.documentElement.dataset.theme = at.get("theme");
  const all = (q) => [...root.querySelectorAll(q)];
  const one = (q, has) => all(q).find((e) => !has || (e.getAttribute("aria-label") || e.textContent).trim().startsWith(has));
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width && r.x >= 0 && r.y >= 0 && r.bottom <= innerHeight - (S.screen === "workbench" ? 24 : 0); };
  // [modifiers beside ⌘, key, what has the badge, where the badge sits]
  const targets = () => {
    const wb = S.screen === "workbench";
    const n = (mod, els, spot) => els.slice(0, 9).map((e, i) => [mod, String(i + 1), e, spot]);
    const list = [
      ...n("", all(".mac-tab"), "end"),
      ["", "T", one(".mac-tab-new"), "after"],
      ["", "0", one(".top .wordmark"), "after"],
      ["", "K", one(".search-trigger"), "end"],
      ["", ",", one(".top .me"), "low"],
      ["", "/", one(".mp-now"), wb ? "end" : "after"],
    ];
    if (wb) list.push(
      ["", "N", one(".wb-newbtn"), "end"],
      ...n("⌥", all(".wb-row").filter(seen), "row"),
      ...n("⌃", all(".wb-etab"), "end"),
      ["", "B", one(".wb-railbtn"), "low"],
      ["", "P", one("button.icon-btn", "Preview"), "low"],
      ["", "O", one("a.icon-btn", "Open page"), "low"],
      ["", "J", one("button.icon-btn", "Panel"), "low"],
      ["⌥", "B", one("button.icon-btn", "Sidebar"), "low"],
      ["", "I", one("button", "Details"), "under"],
      ["", "D", one("button", "Changes"), "under"],
      ["", "Y", one("button", "Needs you"), "under"],
      ["", "L", one("button", "Attach files"), "before"],
    );
    else {
      const nav = (name) => all("a").find((e) => seen(e) && e.getBoundingClientRect().x < 320 && e.textContent.trim().startsWith(name));
      list.push(
        ["⇧", "P", nav("People"), "end"],
        ["⇧", "G", nav("Groups"), "nav"],
        ["⇧", "A", nav("Artifacts"), "nav"],
        ["⇧", "M", nav("Machines"), "nav"],
        ["", "L", one("button", "Pull from the cloud"), "before"],
        ["", "Y", one(".rail-h-act"), "before"],
        ...n("⌥", all(".rail-need-row"), "row"),
        ["⇧", "K", all("a").find((e) => e.textContent.trim() === "See all"), "before"],
      );
    }
    return list.filter(([, , e]) => e && seen(e));
  };
  let now = [];
  function draw() {
    layer.textContent = "";
    now = targets().map(([mod, key, e, spot]) => {
      const k = document.createElement("kbd");
      k.textContent = `${mod}⌘${key}`;
      layer.append(k);
      const r = e.getBoundingClientRect();
      const { width: w, height: h } = k.getBoundingClientRect();
      const mid = r.y + (r.height - h) / 2;
      const [x, y] = {
        end: [r.right - w - 8, mid],
        nav: [r.right - w - 40, mid],
        row: [r.right - w - 6, r.y + 5],
        after: [r.right + 6, mid],
        before: [r.x - w - 8, mid],
        low: [r.x + (r.width - w) / 2, r.bottom - 5],
        under: [r.x + (r.width - w) / 2, r.bottom - 4],
      }[spot];
      Object.assign(k.style, { left: `${Math.min(x, innerWidth - w - 4)}px`, top: `${y}px` });
      return { mod, key, e, k };
    });
  }
  const hold = (on) => { S.held = on; document.body.classList.toggle("is-held", on); };
  function put(screen) {
    S.screen = screen;
    const s = SCREENS[screen];
    root.innerHTML = s.html;
    document.body.className = s.body;
    all(".wb-etab").forEach((e) => e.textContent.includes("Claude ibis") && e.remove());
    root.querySelectorAll("[data-sy]").forEach((e) => (e.scrollTop = e.dataset.sy));
    if (screen === "cards") { const t = all(".mac-tab-t")[0]; t.textContent = "Feed"; }
    root.insertAdjacentHTML("beforeend", '<div class="lights" aria-hidden="true"><i></i><i></i><i></i></div>');
    draw();
    hold(S.held);
  }
  function go(t) {
    t.k.classList.add("is-hit");
    setTimeout(() => t.k.classList.remove("is-hit"), 260);
    const same = [".mac-tab", ".wb-row", ".wb-etab"].find((q) => t.e.matches(q));
    if (same) all(same).forEach((e) => e.classList.toggle("is-on", e === t.e));
  }
  const say = (m) => parent.postMessage(m, "*");
  let wait = 0;
  const down = (e) => {
    if (e.key === "Meta") {
      clearTimeout(wait);
      // A quick ⌘C or ⌘V shows nothing, as Send now's hold does today.
      if (!e.repeat) wait = setTimeout(() => (hold(true), say({ held: true })), 150);
      return;
    }
    if (!e.metaKey) return;
    const key = /^Digit/.test(e.code) ? e.code.slice(5) : /^Key/.test(e.code) ? e.code.slice(3) : e.key;
    const mod = (e.ctrlKey ? "⌃" : "") + (e.altKey ? "⌥" : "") + (e.shiftKey ? "⇧" : "");
    const t = now.find((x) => x.key === key && x.mod === mod);
    if (t) return e.preventDefault?.(), go(t);
    if (!["Alt", "Shift", "Control"].includes(e.key)) clearTimeout(wait);
  };
  const up = (e) => { if (e.key === "Meta") { clearTimeout(wait); hold(false); say({ held: false }); } };
  addEventListener("keydown", down);
  addEventListener("keyup", up);
  addEventListener("click", (e) => {
    e.preventDefault();
    const t = now.find((x) => x.e.contains(e.target));
    if (t) go(t);
  });
  addEventListener("message", ({ data: m }) => {
    if (m.screen) put(m.screen);
    if ("hold" in m) hold(m.hold);
    if (m.theme) document.documentElement.dataset.theme = m.theme;
    if (m.down) down(m.down);
    if (m.up) up(m.up);
  });
  addEventListener("resize", draw);
  put(S.screen);
  document.fonts.ready.then(draw);
}
