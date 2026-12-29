{
  // The sample reply: something the agent decided, with other ways to go, and what's next.
  const CALL = { what: "Threads under each agent", chose: "Up to 5, idle ones too", ways: ["Only running ones", "None"] };
  const NEXT = ["Push main to GitHub (4 commits)", "Add a search box over the agents", "Write a test for the sidebar on a phone"];
  const YOURS = "Log in again on the laptop";
  const SAID = "can the sidebar list agents too?";
  const LINE = "The sidebar lists agents, under Machines";
  const REPLY = "Agents have a section of their own, and each opens to show its threads. Two agents with the same name show their machine beside the name.";
  const NAME = "Claude heron";
  const HUE = "--hue: #6a4fd1; --tint: #eeeafb";

  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const I = (n) => `<svg class="i"><use href="#i-${n}"></use></svg>`;
  const face = (cls = "") => `<span class="av ${cls} av--pic" style="${HUE}"><img alt="" draggable="false" src="${FACE}"></span>`;
  const $ = (sel) => document.querySelector(sel);

  const params = new URLSearchParams(location.search);
  const st = { look: params.get("look") || "new", view: params.get("view") || "thread" };
  const clear = () => Object.assign(st, { way: null, next: NEXT.map(() => false), text: "", parallel: false, sent: null });
  clear();

  /* ---------- the lines ---------- */

  const wayLine = (k) => `${CALL.what}: ${CALL.ways[k]}`;
  const picked = () => [...(st.way == null ? [] : [wayLine(st.way)]), ...NEXT.filter((_, i) => st.next[i])];

  // A line goes in under what's written.
  const add = (line) => {
    const had = st.text.replace(/\s+$/, "");
    st.text = `${had}${had ? "\n" : ""}- ${line}`;
  };
  // And comes out only while it still says what was put there.
  const drop = (line) => {
    const lines = st.text.split("\n");
    const at = lines.indexOf(`- ${line}`);
    if (at < 0) return;
    lines.splice(at, 1);
    st.text = lines.join("\n");
  };
  const isNew = () => st.look === "new";
  const setWay = (k) => {
    if (k === st.way) return;
    if (isNew() && st.way != null) drop(wayLine(st.way));
    if (isNew() && k != null) add(wayLine(k));
    st.way = k;
    update();
  };
  const setNext = (i) => {
    st.next[i] = !st.next[i];
    if (isNew()) (st.next[i] ? add : drop)(NEXT[i]);
    update();
  };

  /* ---------- drawing ---------- */

  const box = (placeholder) => `<form class="cmt-form"><div class="cmt-in"><div class="text-box"><textarea rows="1" aria-label="Reply" placeholder="${placeholder}"></textarea><div class="text-acts">${isNew() ? `<label class="box-check" hidden><input type="checkbox" data-parallel>In parallel</label>` : ""}<button class="icon-btn" type="button" aria-label="Attach files">${I("clip")}</button><span class="q-split"><button class="btn btn--dark q-main" type="submit" aria-label="Send"><span class="q-face">${I("arrowUp")}<span class="q-lbl">Send</span></span></button><button class="btn btn--dark q-caret" type="button" aria-label="Ways to send">${I("down")}</button></span></div></div></div></form>
    <div class="launch-opts chips cmt-opts"><span class="pk"><button class="opt" type="button">${face("av--xs")}<span class="opt-v opt-v--strong">${NAME}</span></button></span><span class="opts-note">Open in a terminal</span></div>`;

  const threadCard = () => {
    const pick = (type, on, attrs, text) => `<label class="sh-pick${on ? " is-on" : ""}"><input type="${type}"${on ? " checked" : ""} ${attrs}><span>${text}</span></label>`;
    const done = !!st.sent;
    return `<div class="sh sh-next"><section><h4><span>What I decided</span></h4><ul>${
      done ? `<li><b>${CALL.what}</b> ${CALL.chose}</li>` : `<li role="radiogroup" aria-label="${CALL.what}"><b>${CALL.what}</b>${pick("radio", st.way == null, 'name="way" data-way=""', CALL.chose)}${CALL.ways.map((w, k) => pick("radio", st.way === k, `name="way" data-way="${k}"`, w)).join("")}</li>`
    }</ul></section><section><h4><span>What's next</span></h4><ul>${NEXT.map((t, i) => (done ? `<li class="sh-pick is-said"><span>${t}</span></li>` : `<li>${pick("checkbox", st.next[i], `data-next="${i}"`, t)}</li>`)).join("")}<li class="sh-pick is-you">${I("hand")}<span><b>Yours</b> ${YOURS}</span></li></ul></section><div data-bar></div></div>`;
  };
  const cmt = (who, av, body, cls = "") => `<div class="cmt ${cls}" data-msg="x" style="${HUE}">${av}<div class="cmt-wide"><div class="cmt-bub"><b>${who}</b>${body}</div><div class="cmt-meta"><time>18:09</time></div></div></div>`;
  const you = `<span class="av av--sm you">Y</span>`;
  const thread = () => `<main class="mk-thread thread-page"><article class="card post post--full" style="${HUE}"><h1 class="post-title post-title--big">Group the sidebar by agent</h1><div class="comments" id="convo">
    ${cmt("You", you, `<p class="plain">${SAID}</p>`)}
    ${cmt(NAME, face("av--sm"), `<div class="md"><p class="verdict"><span class="vchip vchip--done">Done</span><b>${LINE}</b></p></div><div class="md md-rest"><p>${REPLY}</p></div>${threadCard()}`, "cmt-agent  cmt-shaped")}
    ${st.sent ? cmt("You", you, `<p class="plain" style="white-space: pre-wrap">${esc(st.sent)}</p>`) : ""}
    </div><div class="comments">${box("Reply…")}</div></article></main>`;

  const chatNext = () => {
    if (st.sent) return `<div class="cm-say is-more"><div class="cm-bub cm-next"><p class="cm-part-h">Decided</p><div class="cm-line-w"><span><b>${CALL.what}:</b> <span class="cm-chose">${CALL.chose}</span></span></div><div class="cm-yours">${I("hand")}<span><b>Yours:</b> ${YOURS}</span></div></div></div>`;
    return `<div class="cm-say is-more"><div class="cm-bub cm-next has-keys"><p class="cm-part-h">Decided</p><div class="cm-line-w" role="group" aria-label="${CALL.what}"><span><b>${CALL.what}:</b> <span class="cm-chose">${CALL.chose}</span></span>${CALL.ways.map((w, k) => `<button class="cm-way" type="button" data-cmway="${k}" aria-pressed="false">${w}</button>`).join("")}</div><div class="cm-yours">${I("hand")}<span><b>Yours:</b> ${YOURS}</span></div></div><div class="cm-keys" role="group" aria-label="Next">${NEXT.map((t, i) => `<label><span>${t}</span><input type="checkbox" data-next="${i}"></label>`).join("")}</div></div>`;
  };
  const chat = () => `<main class="mk-chat"><div class="cm"><section class="cm-pane cm-thread" aria-label="Thread"><header class="cm-head">${face()}<div class="cm-title"><h2 class="cm-cut">Group the sidebar by agent</h2><p class="cm-cut">${NAME}</p></div></header>
    <div class="cm-convo"><div class="cm-in"><p class="cm-when">Today 18:09</p><div class="cm-say is-you"><div class="cm-bub"><p class="plain">${SAID}</p></div></div><div class="cm-say"><div class="cm-bub"><div class="cm-words"><p class="cm-line">${LINE}</p><div class="md"><p>${REPLY}</p></div></div></div></div>${chatNext()}${st.sent ? `<div class="cm-say is-you"><div class="cm-bub"><p class="plain" style="white-space: pre-wrap">${esc(st.sent)}</p></div></div>` : ""}</div></div>
    ${st.sent ? "" : isNew() ? '<div class="mk-room"></div>' : '<div class="quick-row" data-chat-picks data-bar></div>'}
    <div class="cm-reply"><div class="wb-replycard comments">${box(`Message ${NAME}`)}</div></div></section></div></main>`;

  // Today's buttons for what's picked.
  const bar = () => {
    const el = $("[data-bar]");
    if (!el) return;
    const n = isNew() || st.sent ? 0 : picked().length;
    const says = `Send ${n} choice${n === 1 ? "" : "s"}`;
    if (st.view === "chat") el.innerHTML = n ? `${n > 1 ? '<button class="quick" type="button" data-go="parallel">In parallel</button>' : ""}<button class="quick quick--send" type="button" data-go="">${says}</button>` : "";
    else {
      el.className = n ? "sh-next-go" : "";
      el.innerHTML = n ? `<button class="btn btn--dark btn--sm" type="button" data-go="">${says}</button>${n > 1 ? '<button class="btn btn--line btn--sm" type="button" data-go="parallel">In parallel</button>' : ""}<button class="rs-ghost" type="button" data-clear>Clear</button>` : "";
    }
  };

  let base = 0;
  const fit = () => {
    const t = $("textarea");
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight}px`;
    const room = $(".mk-room");
    if (!room) return;
    const h = $(".cm-reply").offsetHeight;
    base ||= h;
    room.style.height = `${Math.max(0, 50 - (h - base))}px`;
  };
  // What a pick changes, without drawing the box again: the caret stays where you left it.
  function update() {
    const t = $("textarea");
    if (t.value !== st.text) t.value = st.text;
    for (const el of document.querySelectorAll("[data-next]")) el.checked = st.next[el.dataset.next];
    for (const el of document.querySelectorAll("[data-way]")) el.checked = (st.way ?? "") === (el.dataset.way === "" ? "" : +el.dataset.way);
    for (const el of document.querySelectorAll(".sh-pick input")) el.closest("label").classList.toggle("is-on", el.checked);
    for (const el of document.querySelectorAll("[data-cmway]")) {
      const on = st.way === +el.dataset.cmway;
      el.setAttribute("aria-pressed", on);
      el.innerHTML = `${on ? I("check") : ""}${CALL.ways[el.dataset.cmway]}`;
    }
    $(".cm-line-w")?.classList.toggle("is-off", st.way != null);
    const par = $(".box-check");
    if (par) {
      par.hidden = !!st.sent || picked().length < 2;
      if (par.hidden) st.parallel = false;
      par.firstChild.checked = st.parallel;
    }
    bar();
    fit();
  }
  function draw() {
    base = 0;
    $("#app").innerHTML = st.view === "chat" ? chat() : thread();
    for (const b of document.querySelectorAll(".mk [data-look], .mk [data-view]")) b.setAttribute("aria-pressed", b.dataset.look === st.look || b.dataset.view === st.view);
    update();
    const convo = $(".cm-convo");
    if (convo) convo.scrollTop = convo.scrollHeight;
  }
  const send = (text, parallel) => {
    if (!text.trim()) return;
    const sent = parallel ? `${text.trim()}\n\n${PARALLEL}` : text.trim();
    clear();
    st.sent = sent;
    draw();
  };

  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.look || b.dataset.view) {
      Object.assign(st, b.dataset);
      clear();
      draw();
    } else if ("reset" in b.dataset) clear(), draw();
    else if ("clear" in b.dataset) (st.way = null), (st.next = NEXT.map(() => false)), update();
    else if ("cmway" in b.dataset) setWay(st.way === +b.dataset.cmway ? null : +b.dataset.cmway);
    else if ("go" in b.dataset) send(picked().length > 1 ? picked().map((l) => `- ${l}`).join("\n") : picked()[0], b.dataset.go === "parallel");
  });
  document.addEventListener("change", (e) => {
    const d = e.target.dataset;
    if (d.next) setNext(+d.next);
    else if ("way" in d) setWay(d.way === "" ? null : +d.way);
    else if ("parallel" in d) st.parallel = e.target.checked;
  });
  document.addEventListener("input", (e) => {
    if (e.target.tagName !== "TEXTAREA") return;
    st.text = e.target.value;
    // Emptied by hand: nothing's picked any more.
    if (isNew() && !st.text.trim()) (st.way = null), (st.next = NEXT.map(() => false));
    update();
  });
  document.addEventListener("submit", (e) => {
    e.preventDefault();
    send(st.text, isNew() && st.parallel);
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName !== "TEXTAREA" || e.key !== "Enter" || e.shiftKey || e.isComposing || matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    e.target.form.requestSubmit();
  });
  addEventListener("resize", fit);
  document.fonts?.ready.then(fit);
  draw();
  // ?pick=1,2 opens with those ticked, for a picture.
  for (const i of (params.get("pick") || "").split(",").filter(Boolean)) setNext(+i);
}
