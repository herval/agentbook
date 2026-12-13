// The mock's moves: Archive on a card's corner (with Undo), no dragging: a card's column is what its agent says.
// Rows: none or by workspace. The view menu opens on its icon.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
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
  for (const col of $$(".fboard:not(.fboard--row) .board-col")) {
    const shown = $$(".fcard", col).length;
    col.dataset.hidden = Number($(".n", col).textContent) - shown;
  }
})();
