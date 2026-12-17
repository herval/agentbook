// The page's theme (agentbook.css's palettes): System follows the OS, Light and Dark pin it, and the choice is kept
// in this browser ("agentbook.theme"). theme.js applies it before the first paint; a live OS switch needs no
// JavaScript while it is System, because the CSS media query follows it. What draws its own colors (the terminal,
// the browser's bar) hears of every change through onThemeChange.
import { DEFAULT_THEME, themeOrDefault } from "../../plugin/shared/themes.ts";
import { findEdition, type Edition } from "../themes/catalog.ts";
import type { AppState } from "./store.ts";
import { bars, tokens } from "../themes/palette.ts";
import { tellShell } from "./shell.ts";

export type Theme = "system" | "light" | "dark";

// The key usePref("theme") reads and writes, without its "agentbook." prefix.
export const THEME_PREF = "theme";
export const THEME_KEY = `agentbook.${THEME_PREF}`;

// Sign-out clears the person before the next auth response replaces the previous preferences.
export function currentTheme(s: AppState) {
  return themeOrDefault(s.me ? s.auth.prefs?.theme : undefined);
}

export function currentEdition(s: AppState) {
  return findEdition(currentTheme(s));
}

let active = findEdition(DEFAULT_THEME);

export function readTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

// What is on screen now: the pinned choice, else the OS's.
export function effectiveTheme(): "light" | "dark" {
  const theme = readTheme();
  if (theme !== "system") return theme;
  return window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light";
}

function syncBar(theme: Theme): void {
  const bar = bars(active);
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = m.media.includes("dark") ? "dark" : "light";
    m.content = bar[theme === "system" ? own : theme];
  }
}

const listeners = new Set<() => void>();
// Called after every change to what's on screen: a pick here, or the OS switching while it's System.
export function onThemeChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", () => {
  if (readTheme() === "system") for (const fn of listeners) fn();
});

// No data-theme at all means System, so the CSS media query is free to follow the OS.
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  syncBar(theme);
  tellShell("theme", { theme });
  for (const fn of listeners) fn();
}

export function applyEdition(edition?: Edition): void {
  active = edition;
  const root = document.documentElement;
  // An edition never supplies user input. Both palettes come exclusively from the built-in catalog.
  document.getElementById("edition-colors")?.remove();
  if (edition) {
    root.dataset.edition = edition.id;
    root.dataset.form = edition.font.form;
    const rule = (dark: boolean) => Object.entries(tokens(edition, dark)).map(([k, v]) => `--${k}:${v};`).join("");
    const style = document.createElement("style");
    style.id = "edition-colors";
    const selector = ":root[data-edition][data-form]";
    const night = rule(true);
    style.textContent = `${selector}{${rule(false)}}${selector}[data-theme=dark]{${night}}
      @media (prefers-color-scheme: dark){${selector}:not([data-theme=light]){${night}}}`;
    document.head.append(style);
  } else {
    delete root.dataset.edition;
    delete root.dataset.form;
  }

  const mark = edition?.id;
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) {
    icon.type = mark ? "image/svg+xml" : "image/x-icon";
    icon.sizes.value = mark ? "any" : "16x16 32x32";
    icon.href = mark ? `./themes/tabs/${mark}.svg` : "./favicon.ico";
  }
  const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (touch) {
    touch.sizes.value = mark ? "192x192" : "180x180";
    touch.href = mark ? `./themes/icons/${mark}.png` : "./apple-touch-icon.png";
  }
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (manifest) manifest.href = edition ? `./theme-${edition.id}.webmanifest` : "./manifest.webmanifest";
  syncBar(readTheme());
  for (const fn of listeners) fn();
}
