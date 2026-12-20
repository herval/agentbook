// Runs in the demo: the screen as it stands, with its pictures inlined and where each part was scrolled to.
(async () => {
  document.querySelector("[data-install-banner]")?.remove();
  for (const e of document.querySelectorAll("body *")) if (e.scrollTop > 4) e.setAttribute("data-sy", Math.round(e.scrollTop));
  const root = document.querySelector("#root").cloneNode(true);
  // What's drawn over the page, beside #root: the Board's open thread.
  for (const e of document.body.children) if (e.id !== "root" && e.tagName !== "SCRIPT") root.append(e.cloneNode(true));
  root.querySelectorAll("iframe, script, dialog.viewer").forEach((e) => e.remove());
  const files = {};
  for (const img of root.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src");
    if (src.startsWith("data:")) {
      if (src.length > 400) (files[src] ??= null), img.setAttribute("src", `@@${Object.keys(files).indexOf(src)}@@`);
      continue;
    }
    if (!(src in files)) {
      const b = await (await fetch(src)).blob();
      files[src] = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    }
    img.setAttribute("src", `@@${Object.keys(files).indexOf(src)}@@`);
  }
  const vals = Object.entries(files).map(([k, v]) => v || k);
  return JSON.stringify({ body: document.body.className, html: root.innerHTML, files: vals, edition: document.querySelector("#edition-colors")?.textContent || "" });
})()
