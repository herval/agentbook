// The mock's moves: drag Idle → Done (mark it done), Done → Idle (reopen), any card → the Archive bar. Needs you and
// Running take no drops: an agent puts threads there. Rows: none or by workspace. The view menu opens on its icon.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const MOVES = { idle: ["done"], done: ["idle"], needs: [], running: [] };
  const drop = $(".fdrop");
  let dragged = null;
  let toastT = 0;
  function toast(text, undo) {
    $(".toast")?.remove();
    const t = document.createElement("div");
    t.className = "toast";
    t.innerHTML = `${text}${undo ? ' <button class="toast-act" type="button">Undo</button>' : ""}`;
    document.body.append(t);
    if (undo) t.querySelector("button").onclick = () => (undo(), t.remove());
    clearTimeout(toastT);
    toastT = setTimeout(() => t.remove(), 4000);
  }
  const recount = () => {
    for (const col of $$(".fboard:not(.fboard--row) .board-col")) {
      const n = $$(".fcard", col).length + (Number(col.dataset.hidden) || 0);
      $(".n", col).textContent = n;
    }
  };
  function done(card, to) {
    card.dataset.lane = to;
    card.classList.toggle("is-finished", to === "done");
    const say = $(".fcard-say", card);
    if (say) {
      say.classList.toggle("is-done", to === "done");
      if (to === "done" && !$("svg", say)) say.insertAdjacentHTML("afterbegin", '<svg class="i"><use href="#i-check"></use></svg>');
      if (to === "idle") $("svg", say)?.remove();
    }
  }
  document.addEventListener("dragstart", (e) => {
    const card = e.target.closest?.(".fcard");
    if (!card) return;
    dragged = card;
    card.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    const from = card.dataset.lane;
    for (const col of $$(".board-col")) col.classList.toggle("is-no", col.dataset.boardLane !== from && !MOVES[from].includes(col.dataset.boardLane));
    drop.hidden = false;
  });
  document.addEventListener("dragend", () => {
    dragged?.classList.remove("is-dragging");
    dragged = null;
    drop.hidden = true;
    drop.classList.remove("is-over");
    for (const col of $$(".board-col")) col.classList.remove("is-no", "is-over");
  });
  document.addEventListener("dragover", (e) => {
    if (!dragged) return;
    const over = e.target.closest?.(".board-col, .fdrop");
    for (const col of $$(".board-col.is-over")) if (col !== over) col.classList.remove("is-over");
    drop.classList.toggle("is-over", over === drop);
    if (over === drop) return e.preventDefault();
    if (!over || !MOVES[dragged.dataset.lane].includes(over.dataset.boardLane)) return;
    e.preventDefault();
    over.classList.add("is-over");
  });
  document.addEventListener("drop", (e) => {
    if (!dragged) return;
    e.preventDefault();
    const card = dragged;
    const over = e.target.closest?.(".board-col, .fdrop");
    const title = $(".bcard-t", card).textContent;
    if (over === drop) {
      const parent = card.parentElement;
      const next = card.nextElementSibling;
      card.remove();
      recount();
      return toast(`Archived “${title}”.`, () => (parent.insertBefore(card, next), recount()));
    }
    if (!over || !MOVES[card.dataset.lane].includes(over.dataset.boardLane)) return;
    const from = card.dataset.lane;
    const to = over.dataset.boardLane;
    const back = card.nextElementSibling;
    const fromCol = card.parentElement;
    over.insertBefore(card, $(".fcard", over) || $(".fcol-more, .board-empty", over));
    done(card, to);
    recount();
    toast(to === "done" ? "Marked done. A new message from you or its agent opens it again." : "Opened again: it's Idle.", () => (fromCol.insertBefore(card, back), done(card, from), recount()));
  });
  // Archive on hover
  document.addEventListener("click", (e) => {
    const x = e.target.closest(".fcard-x");
    if (x) {
      const card = x.closest(".fcard");
      const parent = card.parentElement;
      const next = card.nextElementSibling;
      card.remove();
      recount();
      return toast(`Archived “${$(".bcard-t", card).textContent}”.`, () => (parent.insertBefore(card, next), recount()));
    }
    if (e.target.closest(".bcard-t, .bcard-acts .btn")) e.preventDefault();
    const more = e.target.closest(".fcol-more");
    if (more) more.textContent = "The rest show here (not in the mock)";
    const row = e.target.closest(".frow-h");
    if (row) row.parentElement.classList.toggle("is-folded");
    const menuBtn = e.target.closest("[data-mock-menu], [data-mock-open]");
    const menu = $(".fb-show .fb-menu");
    if (menuBtn) {
      menu.hidden = !menu.hidden;
      return e.stopPropagation();
    }
    const pick = e.target.closest("[data-rows-pick]");
    if (pick) {
      const v = pick.dataset.rowsPick;
      $(".fboard[data-rows]").hidden = v !== "none";
      $(".fswim").hidden = v !== "ws";
      for (const b of $$("[data-rows-pick]")) b.classList.toggle("is-on", b.dataset.rowsPick === v);
      return;
    }
    if (menu && !e.target.closest(".fb-menu")) menu.hidden = true;
  });
  // The open view menu, for a screenshot: board.html#menu. Rows by workspace: board.html#rows.
  if (location.hash === "#menu") $(".fb-show .fb-menu").hidden = false;
  if (location.hash === "#rows") $('[data-rows-pick="ws"]').click();
  // Mid-drag, frozen: an Idle card on its way to Done.
  if (location.hash === "#drag") {
    const card = $('.fboard .board-col[data-board-lane="idle"] .fcard:nth-of-type(3)');
    card.classList.add("is-dragging");
    for (const col of $$(".fboard .board-col")) col.classList.toggle("is-no", ["needs", "running"].includes(col.dataset.boardLane));
    $('.fboard .board-col[data-board-lane="done"]').classList.add("is-over");
    drop.hidden = false;
  }
  for (const col of $$(".fboard:not(.fboard--row) .board-col")) {
    const shown = $$(".fcard", col).length;
    col.dataset.hidden = Number($(".n", col).textContent) - shown;
  }
})();
