import type { Edition } from "./catalog.ts";

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function mix(a: string, b: string, amount: number): string {
  const end = rgb(b);
  return "#" + rgb(a).map((v, i) => Math.round(v + (end[i] - v) * amount).toString(16).padStart(2, "0")).join("");
}

function luma(color: string): number {
  return rgb(color).reduce((sum, byte, i) => {
    const v = byte / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
}

export function contrast(a: string, b: string): number {
  const x = luma(a), y = luma(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// Keep the intended hue where possible, including the small text on tinted controls.
function legible(color: string, background: string): string {
  if (contrast(color, background) >= 4.5) return color;
  const target = contrast("#000000", background) > contrast("#ffffff", background) ? "#000000" : "#ffffff";
  for (let i = 1; i < 10; i++) {
    const shade = mix(color, target, i / 10);
    if (contrast(shade, background) >= 4.5) return shade;
  }
  return target;
}

// Selected text's background: the theme's own color, darkened (lightened in dark mode) until it shows on every surface
// with text on it, as a browser's own selection does.
export const SELECT_CONTRAST = 1.4;
function selection(color: string, ink: string, surfaces: string[]): string {
  for (let i = 0; i < 50; i++) {
    const shade = mix(color, ink, i / 50);
    if (surfaces.every((s) => contrast(shade, s) >= SELECT_CONTRAST)) return shade;
  }
  return ink;
}

export function bars(e?: Edition) {
  if (!e) return { light: "#ffffff", dark: "#1a212b" };
  const p = e.colors;
  return { light: p.top, dark: p.dim };
}

export function tokens(e: Edition, dark: boolean) {
  const { font, tile, foreground, word, id } = e;
  const p = e.colors;
  const card = dark ? (p.nightCard ?? mix(p.night, "#ffffff", 0.061)) : p.card;
  const ink = dark ? (p.nightInk ?? mix(p.card, "#ffffff", 0.22)) : p.ink;
  const top = dark ? p.dim : p.top;
  const logo = legible(dark ? (p.nightLogo ?? p.top) : p.logo, top);
  // Tint away from the lettering to preserve hover contrast.
  const tintInk = contrast(logo, mix(top, logo, 0.19)) >= 4.5 ? logo : luma(logo) > luma(top) ? "#000000" : "#ffffff";
  const field = mix(top, tintInk, luma(top) < 0.26 ? 0.105 : 0.076);
  const press = mix(field, tintInk, 0.09);
  const muted = mix(logo, top, 0.22);
  const primary = dark ? legible(p.nightAction ?? tile, card) : p.action;
  // CRT's tile is dark even in light mode. Use the phosphor color for highlights.
  const highlight = p.tint ?? tile;
  const tint = dark ? mix(card, primary, 0.12) : mix(card, highlight, 0.17);
  // Dark selections must leave room for the text highlight on top of an active row.
  const active = dark ? mix(card, primary, 0.2) : mix(card, highlight, 0.25);
  const accent = legible(legible(primary, card), active);
  const bg = dark ? p.night : p.base;
  const well = mix(card, ink, dark ? 0.075 : 0.048);
  // A colored backing keeps the art intact on a contrasting header, particularly in dark mode.
  const backed = dark;
  const mini = `${font.small}px`;
  return {
    bg, card, ink, well, hover: mix(card, ink, dark ? 0.13 : 0.084),
    "ink-2": legible(mix(ink, card, dark ? 0.23 : 0.245), bg),
    "ink-3": legible(legible(mix(ink, card, dark ? 0.31 : 0.328), card), bg),
    "on-ink": dark ? p.ink : card,
    line: mix(card, ink, dark ? 0.15 : 0.117), "line-2": mix(card, ink, dark ? 0.24 : 0.21),
    sun: p.notice, "on-sun": "#201A0D", "on-sun-2": legible("#57410D", p.notice),
    "sun-card": mix(card, p.notice, dark ? 0.112 : 0.154), "sun-edge": mix(card, p.notice, dark ? 0.36 : 0.8),
    "sun-ink": dark ? "#F6D78A" : "#705006",
    green: dark ? "#6ED8A2" : "#16764D", "green-solid": "#18734D",
    red: dark ? "#FF897D" : "#B72F1E", "red-solid": "#BC3622",
    shadow: `0 0 0 1px ${mix(card, ink, 0.088)}, 0 3px 9px rgb(17 18 33 / ${dark ? 11 : 3}%)`,
    font: `"${font.body}", "Geist", system-ui, sans-serif`, mono: `"${font.mono}", "Geist Mono", ui-monospace, monospace`,
    "ab-head": `"${font.heading}", "Geist", system-ui, sans-serif`, "ab-weight": font.weight,
    "ab-size": `${font.size / 16}rem`,
    "ab-corner": `${font.radius}px`, "ab-mini": mini, "ab-shape": font.form === "round" ? "999px" : mini,
    "ab-top": top, "ab-logo": logo, "ab-top-field": field, "ab-muted": Math.min(contrast(muted, press), contrast(muted, field), contrast(muted, top)) >= 4.5 ? muted : logo,
    "ab-press": press, "ab-active": active, "ab-tint": tint, "ab-select": selection(dark ? active : highlight, ink, [bg, card, well, tint, active]), "ab-a": accent, "ab-cta": primary,
    "ab-label": legible(dark ? p.ink : p.label, primary),
    "ab-rule": mix(card, ink, dark ? 0.4 : 0.67), "ab-badge": tile, "ab-badge-ink": legible(foreground, tile),
    "ab-tile": backed ? tile : "transparent", "ab-pad": backed ? "7%" : "0%",
    "ab-mark": `url("./themes/art/${id}.svg")`, "ab-full": `url("./themes/icons/${id}.png")`,
    "ab-letter": `url("./themes/type/${word}.svg")`,
  };
}

// The app installs one palette at a time. Chrome packages the same rules in a static stylesheet.
export function editionCss(edition: Edition, selector: string) {
  const rule = (dark: boolean) => Object.entries(tokens(edition, dark)).map(([k, v]) => `--${k}:${v};`).join("");
  const night = rule(true);
  return `${selector}{${rule(false)}}${selector}[data-theme=dark]{${night}}
    @media (prefers-color-scheme: dark){${selector}:not([data-theme=light]){${night}}}`;
}
