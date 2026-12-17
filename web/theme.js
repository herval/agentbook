// Runs in the page's head, before the stylesheet paints: a pinned Light/Dark theme is applied to <html> from
// localStorage, so a dark page never flashes light, and the browser's bar (the theme-color metas above this script)
// takes the same theme. No data-theme means System, which agentbook.css's media query and the metas' own media
// follow. A file of its own (not inline) because the page is served under script-src 'self'. lib/theme.ts owns the
// key, the colors and the toggle.
(function () {
  try {
    var theme = localStorage.getItem("agentbook.theme");
    if (theme !== "light" && theme !== "dark") return;
    document.documentElement.dataset.theme = theme;
    var bars = document.querySelectorAll('meta[name="theme-color"]');
    var selected = Array.from(bars).find(function (m) { return m.media.includes(theme); });
    if (selected) bars.forEach(function (m) { m.content = selected.content; });
  } catch (e) {}
})();
