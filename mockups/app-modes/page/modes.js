{
  const at = new URLSearchParams(location.hash.slice(1));
  const phone = at.get("dev") === "phone";
  const S = { mode: at.get("mode") || "cards", screen: at.get("screen") || "home", pop: at.get("pop") === "1", menu: at.get("menu") === "1" };
  const MODES = [["cards", "cards", "Cards"], ["compact", "steps", "Compact"], ["board", "board", "Board"], ["inbox", "inbox", "Inbox"], ["pictures", "image", "Pictures"], ["workbench", "split", "Workbench"], ["chat", "comment", "Chat"]];
  const root = document.getElementById("root");
  const I = (n, c = "") => `<svg class="i ${c}"><use href="#i-${n}"></use></svg>`;
  const el = (html) => Object.assign(document.createElement("template"), { innerHTML: html }).content.firstElementChild;
  const $ = (q) => root.querySelector(q);

  const picker = () => {
    const [, ico, name] = MODES.find(([k]) => k === S.mode);
    const all = MODES.map(([k, i, n]) => `<button type="button" role="menuitemradio" data-mode="${k}" aria-checked="${k === S.mode}">${I(i)}<span>${n}</span>${k === S.mode ? I("check", "ok") : ""}</button>`).join("");
    return el(`<div class="mp"><button class="mp-now" type="button" data-pop aria-haspopup="menu" aria-expanded="${S.pop}"><span class="mp-what">Mode</span>${I(ico)}<b>${name}</b>${I("down", "mp-down")}</button>${S.pop ? `<div class="mp-list" role="menu" aria-label="Mode">${all}</div>` : ""}</div>`);
  };
  const nameOf = () => S.screen === "artifacts" ? "artifacts" : S.screen === "thread" ? `thread-${["board", "workbench", "chat"].includes(S.mode) ? S.mode : "cards"}` : `home-${S.mode}`;
  function put(name) {
    const s = SCREENS[name];
    root.innerHTML = s.html;
    document.body.className = `${s.body} ${phone ? "is-phone" : "is-wide"}${S.menu ? " drawer-left" : ""}`;
  }
  // The chat's or the Workbench's list of threads stays; what's beside the list is the screen you went to.
  function beside() {
    const page = document.createElement("div");
    page.className = "mode-page";
    page.append(el(`<div>${SCREENS.artifacts.html}</div>`).querySelector("main.ls-page"));
    put(S.mode === "chat" ? "home-chat" : "thread-workbench");
    const box = $(S.mode === "chat" ? ".cm" : ".wb");
    [...box.children].slice(1).forEach((c) => c.remove());
    if (S.mode === "workbench") box.classList.add("wb--page");
    box.append(page);
    root.querySelectorAll(".wb-row.is-on, .cm-rows .is-on").forEach((r) => r.classList.remove("is-on"));
  }
  function render() {
    if (S.screen === "artifacts" && !phone && ["chat", "workbench"].includes(S.mode)) beside();
    else put(nameOf());
    root.querySelectorAll(".fb-show").forEach((e) => e.remove());
    // The head of the left column, whichever this mode has: the sidebar, the Workbench's rail, the chat's list. The
    // Board has none: the head of its bar.
    const nav = $("[data-menu] .nav--top");
    if (!phone) {
      const side = $(".shell > .col-side > .nav--top");
      if (side) side.before(picker());
      else if ($(".wb-railbox")) $(".wb-railbox").prepend(picker());
      else if ($(".cm-list-h h1")) $(".cm-list-h h1").replaceWith(picker());
      else if (S.mode === "board" && $("main .list-head")) $("main .list-head").prepend(picker());
      else nav?.before(picker());
    } else nav?.before(picker());
    for (const e of root.querySelectorAll("[data-sy]")) e.scrollTop = +e.dataset.sy;
  }
  const to = (next) => {
    Object.assign(S, { pop: false }, next);
    render();
    scrollTo(0, 0);
  };
  addEventListener("click", (e) => {
    const hit = (q) => e.target.closest?.(q);
    if (hit("a[href]")) e.preventDefault();
    let m;
    if ((m = hit("[data-mode]"))) {
      const k = m.dataset.mode;
      // The thread that's open stays open in the mode you go to; the mode you're in goes back to all your threads.
      return to({ mode: k, menu: false, screen: S.screen === "thread" && k !== S.mode ? "thread" : "home" });
    }
    if (hit("[data-pop]")) return to({ pop: !S.pop });
    if (hit("[data-drawer=left], .drawer-x, .scrim")) return to({ menu: !S.menu });
    if (hit("a[href='#/artifacts']")) return to({ screen: "artifacts", menu: false });
    if (hit(".wordmark, [data-chat-close], .top-back, [data-chat-new], [data-nav=feed]")) return to({ screen: "home", menu: false });
    if (S.mode === "board" && S.screen === "thread" && hit("button[aria-label=Close], button[title=Close]")) return to({ screen: "home" });
    if (hit("a[href^='#/threads/'], [data-wb-row], .cm-rows > *, .bcard")) return to({ screen: "thread", menu: false });
    if (S.pop) to({});
  }, true);
  addEventListener("keydown", (e) => e.key === "Escape" && (S.pop || S.menu) && to({ menu: false }));
  addEventListener("message", (e) => {
    if (e.data?.theme) document.documentElement.dataset.theme = e.data.theme;
  });
  render();
}
