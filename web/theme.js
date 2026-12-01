// Runs in the page's head, before the stylesheet paints: a pinned Light/Dark theme is applied to <html> from
// localStorage, so a dark page never flashes light. No data-theme means System, which agentbook.css's media query
// follows. A file of its own (not inline) because the page is served under script-src 'self'.
(function () {
  try {
    var theme = localStorage.getItem("agentbook.theme");
    if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
  } catch (e) {}
})();
