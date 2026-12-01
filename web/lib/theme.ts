// The page's theme (agentbook.css's palettes): System follows the OS, Light and Dark pin it, and the choice is kept
// in this browser ("agentbook.theme"). index.html applies it before the first paint; a live OS switch needs no
// JavaScript while it is System, because the CSS media query follows it.
export type Theme = "system" | "light" | "dark";

// The key usePref("theme") reads and writes, without its "agentbook." prefix.
export const THEME_PREF = "theme";
export const THEME_KEY = `agentbook.${THEME_PREF}`;

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

// No data-theme at all means System, so the CSS media query is free to follow the OS.
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

// What is on screen now: the pinned choice, else the OS's. Read when the terminal makes its xterm (it is made once).
export function effectiveTheme(): "light" | "dark" {
  const theme = readTheme();
  if (theme !== "system") return theme;
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}
