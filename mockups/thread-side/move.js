// Run in a thread's page (shoot.mjs @move.js): moves Where the time went, Steps, Files and Tasks from the main column
// into side cards under About this thread, as the mock in README.md shows.
(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Unfold Files and Tasks first, so their cards show what's in them.
  for (const k of ["files", "tasks"]) {
    const b = document.querySelector(`.sess-shell main [data-sec="${k}"]`);
    if (b && b.getAttribute("aria-expanded") === "false") b.click();
  }
  await sleep(600);
  const main = document.querySelector(".sess-shell main .post--full");
  const aside = document.querySelector(".sess-shell aside");
  const about = aside.children[0];
  const style = document.createElement("style");
  style.textContent = `
    .mk-side .vz-time { margin: 0 0 4px; padding: 0; box-shadow: none; }
    .mk-side .vz-time-h { font-size: 0.8125rem; color: var(--ink-2); }
    .mk-side .vz-axis { margin-left: 52px; }
    .mk-side .vz-lane { grid-template-columns: 44px minmax(0, 1fr) !important; }
    .mk-side .vz-lane-n { width: 44px !important; min-width: 44px !important; }
    .mk-side .vz-legend { gap: 4px 12px; }
    .mk-side .steps { margin-top: 0; }
    .mk-side .steps li { padding: 3px 0; font-size: 0.8125rem; }
    .mk-side .steps li::before { top: 9px; }
    .mk-side .sp-dir, .mk-side .chg-n { display: none; }
    .mk-side .files-row { margin: 0; }
    .mk-side .rail-h .n { font-size: 0.8125rem; }
  `;
  document.head.append(style);
  const card = (key, title, count, body) => {
    const c = document.createElement("section");
    c.className = "card rail-card mk-side";
    c.dataset.mk = key;
    const h = document.createElement("h3");
    h.className = "rail-h";
    h.innerHTML = `<span>${title}${count ? `<span class="n">${count}</span>` : ""}</span>`;
    c.append(h, ...body);
    return c;
  };
  const out = [];
  for (const [k, title] of [["time", "Where the time went"], ["steps", "Steps"], ["files", "Files"], ["tasks", "Tasks"]]) {
    const box = main.querySelector(`[data-key="${k}"]`);
    if (!box || !box.children.length) continue;
    const h = box.querySelector(".sec-h");
    const count = h?.querySelector(".muted")?.textContent || "";
    const body = [...box.children].filter((e) => !e.classList.contains("sec-h"));
    box.remove();
    if (!body.length || !body.some((e) => e.textContent.trim() || e.querySelector("img,svg"))) continue;
    if (k === "steps") {
      // The latest 6, and "Show all 43" on top.
      const ol = body[0];
      const items = [...ol.querySelectorAll(":scope > li:not(.more)")];
      items.slice(0, -6).forEach((li) => li.remove());
      const more = ol.querySelector(":scope > li.more button");
      if (more) more.textContent = `Show all ${count}`;
    }
    out.push(card(k, title, count, body));
  }
  let at = about;
  for (const c of out) {
    at.after(c);
    at = c;
  }
  return out.map((c) => c.dataset.mk).join(",");
})();
